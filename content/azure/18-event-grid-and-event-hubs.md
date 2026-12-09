# Event Grid & Event Hubs

Azure's two event services: **Event Grid** pushes small "something happened" notifications to handlers (for example, a claim document was uploaded), and **Event Hubs** ingests high-volume streams of events for many consumers to read at their own pace (for example, claims telemetry). This page covers both, how they differ from Service Bus and Storage Queues, and how to use them from .NET.

## 1. Events vs Messages

The first question is always: am I sending an **event** or a **message**?

| | Event | Message |
| --- | --- | --- |
| Meaning | A fact: "blob X was created", "claim 1002 was approved" | A command or job: "send approval email for claim 1002" |
| Publisher's expectation | Doesn't care who (if anyone) reacts | Expects a specific consumer to process it |
| Payload | Small, often just a pointer (ID, URL) | Can carry the full data needed for the work |
| Typical service | Event Grid (discrete events), Event Hubs (streams) | Service Bus, Storage Queues |

Two kinds of events:

- **Discrete events** report a state change you act on, one by one: `BlobCreated`, `ClaimSubmitted`. Use **Event Grid**.
- **Event streams (telemetry)** are a series of data points you analyse in aggregate: page views, device readings, claim-processing metrics per second. Use **Event Hubs**.

> Rule of thumb: if losing ordering and getting at-least-once push delivery is fine and you want fan-out to handlers, use Event Grid. If you need to ingest thousands to millions of events per second and replay them, use Event Hubs. If the receiver must do a piece of work reliably (with sessions, transactions, duplicate detection), use Service Bus (see "Azure Service Bus").

## 2. Event Grid Concepts

Event Grid is a fully managed, push-based event routing service. It delivers events over HTTP to handlers, with filtering, retries and dead-lettering.

| Concept | What it is | Claims example |
| --- | --- | --- |
| **Event source** | Where the event happens | Storage account `stclaimsdocsdev`, the Claims API |
| **System topic** | A topic Azure creates for an Azure service's built-in events | Blob events from `stclaimsdocsdev` |
| **Custom topic** | Your own endpoint you publish application events to | `egt-claims-dev` for `Claims.ClaimSubmitted` |
| **Event subscription** | Routing rule: which events go to which handler | "BlobCreated in `claim-documents` → `func-claims-dev`" |
| **Event handler** | Receives the event | Azure Function, Service Bus queue/topic, Storage queue, Event Hub, webhook, Logic App |
| **Filters** | Narrow what a subscription receives | Event type, subject prefix/suffix, advanced filters on data fields |
| **Partner topics** | Events from SaaS partners | Out of scope here |

**Event Grid namespaces** are a newer resource type that adds pull delivery and MQTT support on top of the push model described here. Basic topics + push delivery remain the common choice for app integration. Check current Microsoft Learn docs for which features are GA in namespaces.

### Event schemas

Event Grid supports its own **Event Grid schema** and the open **CloudEvents 1.0** schema. Prefer **CloudEvents** for new work: it is a CNCF standard, portable between clouds and tools.

```json
{
  "specversion": "1.0",
  "type": "Microsoft.Storage.BlobCreated",
  "source": "/subscriptions/{sub-id}/resourceGroups/rg-claims-dev/providers/Microsoft.Storage/storageAccounts/stclaimsdocsdev",
  "id": "9aeb0fdf-c01e-0131-0922-9eb54906e209",
  "time": "2026-12-09T10:15:00Z",
  "subject": "/blobServices/default/containers/claim-documents/blobs/1002/discharge-summary.pdf",
  "datacontenttype": "application/json",
  "data": {
    "api": "PutBlob",
    "contentType": "application/pdf",
    "contentLength": 524288,
    "url": "https://stclaimsdocsdev.blob.core.windows.net/claim-documents/1002/discharge-summary.pdf"
  }
}
```

Note the event carries the **URL**, not the file. The handler downloads the blob if it needs it.

### Delivery, retries and dead-lettering

- Delivery is **at least once** and **not ordered**. Handlers must be **idempotent** (processing the same event twice must be safe).
- If the handler fails or times out, Event Grid retries with exponential backoff. Defaults (check current docs): up to **30 attempts** over **24 hours** (event time-to-live 1440 minutes). Both are configurable per subscription.
- Some errors are not retried (for example, 400 Bad Request, 413 Payload Too Large); those events go straight to dead-letter if configured.
- **Dead-lettering**: configure a storage blob container; undeliverable events are written there as JSON so you can inspect and replay them. Without it, they are dropped.
- Webhook handlers must pass an **endpoint validation handshake** (Event Grid sends a validation event the endpoint must echo or confirm). Azure Functions, Service Bus and Storage queue handlers do this automatically.

## 3. Reacting to BlobCreated on claim-documents

Scenario: when the Claims Portal uploads a document to `claim-documents/{claimId}/...`, run a virus scan and OCR, then record the result against the claim.

```mermaid
graph LR
  P["Claims Portal"] -->|upload SAS / API| B["stclaimsdocsdev / claim-documents"]
  B -->|BlobCreated| EG["Event Grid system topic"]
  EG -->|filtered subscription| F["func-claims-dev ScanDocument"]
  F -->|OCR + scan result| SQL["Azure SQL TechNotesDb"]
  EG -.->|undeliverable| DL["dead-letter container"]
```

### Create the system topic and subscription (CLI)

```bash
RG=rg-claims-dev
STORAGE_ID=$(az storage account show -n stclaimsdocsdev -g $RG --query id -o tsv)
FUNC_ID=$(az functionapp function show -g $RG -n func-claims-dev \
  --function-name ScanDocument --query id -o tsv)

# System topic for the storage account's events
az eventgrid system-topic create -g $RG -n egst-claimsdocs-dev \
  --location centralindia \
  --topic-type Microsoft.Storage.StorageAccounts \
  --source $STORAGE_ID

# Subscription: only BlobCreated in claim-documents, delivered as CloudEvents
az eventgrid system-topic event-subscription create -g $RG \
  --system-topic-name egst-claimsdocs-dev \
  -n sub-scan-documents \
  --endpoint-type azurefunction --endpoint $FUNC_ID \
  --included-event-types Microsoft.Storage.BlobCreated \
  --subject-begins-with /blobServices/default/containers/claim-documents/ \
  --event-delivery-schema cloudeventschemav1_0 \
  --max-delivery-attempts 10 --event-ttl 1440 \
  --deadletter-endpoint "$STORAGE_ID/blobServices/default/containers/eventgrid-deadletter"
```

The region can be any region; it should match the storage account's region for system topics.

### The same in Bicep

```bicep
param location string = resourceGroup().location
param storageAccountName string = 'stclaimsdocsdev'
param functionAppName string = 'func-claims-dev'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: storageAccountName
}

resource funcApp 'Microsoft.Web/sites@2023-12-01' existing = {
  name: functionAppName
}

resource systemTopic 'Microsoft.EventGrid/systemTopics@2024-06-01-preview' = {
  name: 'egst-claimsdocs-dev'
  location: location
  properties: {
    source: storage.id
    topicType: 'Microsoft.Storage.StorageAccounts'
  }
}

resource scanSub 'Microsoft.EventGrid/systemTopics/eventSubscriptions@2024-06-01-preview' = {
  parent: systemTopic
  name: 'sub-scan-documents'
  properties: {
    eventDeliverySchema: 'CloudEventSchemaV1_0'
    destination: {
      endpointType: 'AzureFunction'
      properties: {
        resourceId: '${funcApp.id}/functions/ScanDocument'
        maxEventsPerBatch: 1
      }
    }
    filter: {
      includedEventTypes: [ 'Microsoft.Storage.BlobCreated' ]
      subjectBeginsWith: '/blobServices/default/containers/claim-documents/'
      subjectEndsWith: '.pdf'
    }
    retryPolicy: {
      maxDeliveryAttempts: 10
      eventTimeToLiveInMinutes: 1440
    }
    deadLetterDestination: {
      endpointType: 'StorageBlob'
      properties: {
        resourceId: storage.id
        blobContainerName: 'eventgrid-deadletter'
      }
    }
  }
}
```

API versions in Bicep change; use the latest your tooling suggests.

### The Function (isolated worker)

Package: `Microsoft.Azure.Functions.Worker.Extensions.EventGrid`.

```csharp
using Azure.Messaging;                       // CloudEvent
using Azure.Storage.Blobs;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Extensions.Logging;

public class ScanDocument(BlobServiceClient blobs, IClaimDocumentRepository repo, ILogger<ScanDocument> log)
{
    [Function(nameof(ScanDocument))]
    public async Task Run([EventGridTrigger] CloudEvent cloudEvent, CancellationToken ct)
    {
        var data = cloudEvent.Data!.ToObjectFromJson<BlobCreatedData>()!;
        var blobUri = new BlobUriBuilder(new Uri(data.Url));

        // subject: /blobServices/default/containers/claim-documents/blobs/1002/discharge-summary.pdf
        var claimId = int.Parse(blobUri.BlobName.Split('/')[0]);

        // Idempotency: Event Grid can deliver the same event twice
        if (await repo.AlreadyProcessedAsync(cloudEvent.Id, ct))
        {
            log.LogInformation("Event {EventId} already processed", cloudEvent.Id);
            return;
        }

        var blob = blobs.GetBlobContainerClient(blobUri.BlobContainerName).GetBlobClient(blobUri.BlobName);
        await using var stream = await blob.OpenReadAsync(cancellationToken: ct);

        var scanClean = await VirusScanner.ScanAsync(stream, ct);   // your AV integration
        var text = scanClean ? await Ocr.ExtractTextAsync(blob.Uri, ct) : null;  // e.g. Document Intelligence

        await repo.SaveScanResultAsync(claimId, blobUri.BlobName, scanClean, text, cloudEvent.Id, ct);
        log.LogInformation("Scanned {Blob} for claim {ClaimId}: clean={Clean}", blobUri.BlobName, claimId, scanClean);
    }

    private sealed record BlobCreatedData(string Url, string ContentType, long ContentLength);
}
```

`BlobServiceClient` is registered in `Program.cs` with `new BlobServiceClient(new Uri("https://stclaimsdocsdev.blob.core.windows.net"), new DefaultAzureCredential())`, and the Function's managed identity has **Storage Blob Data Reader**.

**Alternative:** the Blob trigger with `Source = BlobTriggerSource.EventGrid` uses Event Grid under the hood and gives you the blob stream directly. It is the recommended low-latency blob trigger on the Flex Consumption plan. The explicit Event Grid trigger shown above gives more control over filters and dead-lettering. See "Azure Functions".

## 4. Publishing Custom Events from the Claims API

The Claims API publishes `Claims.ClaimSubmitted` and `Claims.ClaimApproved` events to a custom topic so other teams can subscribe without the API knowing about them.

```bash
az eventgrid topic create -g rg-claims-dev -n egt-claims-dev -l centralindia \
  --input-schema cloudeventschemav1_0

# Disable access keys and use Entra ID only (recommended)
az eventgrid topic update -g rg-claims-dev -n egt-claims-dev --disable-local-auth true

# Let the API's managed identity publish
TOPIC_ID=$(az eventgrid topic show -g rg-claims-dev -n egt-claims-dev --query id -o tsv)
PRINCIPAL_ID=$(az identity show -g rg-claims-dev -n id-claims-api --query principalId -o tsv)
az role assignment create --assignee-object-id $PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "EventGrid Data Sender" --scope $TOPIC_ID
```

Package: `Azure.Messaging.EventGrid`.

```csharp
// Program.cs
builder.Services.AddSingleton(sp =>
    new EventGridPublisherClient(
        new Uri(builder.Configuration["EventGrid:TopicEndpoint"]!),   // https://egt-claims-dev.centralindia-1.eventgrid.azure.net/api/events
        new DefaultAzureCredential()));

// ClaimsService.cs
public sealed record ClaimApprovedEvent(int ClaimId, string PatientName, decimal Amount, DateTimeOffset ApprovedAt);

public class ClaimsService(AppDbContext db, EventGridPublisherClient events)
{
    public async Task ApproveAsync(int claimId, CancellationToken ct)
    {
        var claim = await db.Claims.Include(c => c.Patient).SingleAsync(c => c.ClaimId == claimId, ct);
        claim.Status = "Approved";
        await db.SaveChangesAsync(ct);

        var evt = new CloudEvent(
            source: "/claims-api",
            type: "Claims.ClaimApproved",
            jsonSerializableData: new ClaimApprovedEvent(claim.ClaimId, claim.Patient.Name, claim.Amount, DateTimeOffset.UtcNow))
        {
            Subject = $"claims/{claim.ClaimId}"
        };

        await events.SendEventAsync(evt, ct);
    }
}
```

**Reliability caveat:** saving to SQL and publishing the event are two separate operations. If the publish fails after the commit, the event is lost. For important events use the **transactional outbox pattern** (write the event to an `Outbox` table in the same transaction, a background worker publishes it). See "Azure Service Bus" and the Microservices pages.

**Subscribing** to the custom topic is the same as for system topics: `az eventgrid event-subscription create --source-resource-id $TOPIC_ID --endpoint-type servicebusqueue ...` routes `Claims.ClaimApproved` into the `claim-approved` queue, for example, so the notification Function keeps reading from Service Bus.

## 5. Event Hubs Concepts

Event Hubs is a big-data **streaming** platform: a partitioned, append-only log. Producers append events; consumers read from any position and can **replay**. It is not a queue: reading an event does not delete it.

| Concept | Meaning |
| --- | --- |
| **Namespace** | Container with an FQDN, e.g. `evhns-claims-dev.servicebus.windows.net` |
| **Event hub** | A stream (like a Kafka topic), e.g. `claims-telemetry` |
| **Partition** | Ordered sequence of events. Ordering is guaranteed only within a partition. Partition count sets max parallel readers per consumer group |
| **Partition key** | Hashed to choose a partition; same key → same partition → ordered (e.g. key = `hospitalId`) |
| **Consumer group** | An independent view of the stream with its own positions. One per downstream application (`$Default`, `analytics`, `alerts`) |
| **Offset / sequence number** | Position of an event in a partition |
| **Checkpoint** | A consumer saving "I've processed up to here" (in blob storage) so a restart resumes from there |
| **Retention** | How long events are kept (time-based, not consumption-based) |
| **Capture** | Automatically writes the stream to Blob Storage / Data Lake as Avro (or Parquet via other options) |

### Tiers and capacity (hedged)

| Tier | Capacity unit | Notes (check current docs) |
| --- | --- | --- |
| Basic | Throughput units (TU) | One consumer group, short retention, no Capture, no Kafka |
| Standard | Throughput units, optional auto-inflate | Multiple consumer groups, Kafka endpoint, Capture (extra cost), retention up to 7 days |
| Premium | Processing units (PU) | Isolated resources, longer retention, more partitions, private networking features |
| Dedicated | Capacity units (CU) | Single-tenant clusters for very large workloads |

A Standard **throughput unit** has historically meant roughly 1 MB/s or 1,000 events/s ingress and 2 MB/s egress. Limits and prices change: check Microsoft Learn and the pricing calculator.

**Partitions:** choose enough for your peak parallelism (number of concurrent readers in a consumer group). On lower tiers the partition count cannot be changed after creation.

```bash
az eventhubs namespace create -g rg-claims-dev -n evhns-claims-dev -l centralindia \
  --sku Standard --capacity 1 --enable-auto-inflate true --maximum-throughput-units 4 \
  --disable-local-auth true

az eventhubs eventhub create -g rg-claims-dev --namespace-name evhns-claims-dev \
  -n claims-telemetry --partition-count 4 --retention-time-in-hours 72 --cleanup-policy Delete

az eventhubs eventhub consumer-group create -g rg-claims-dev --namespace-name evhns-claims-dev \
  --eventhub-name claims-telemetry -n analytics

# RBAC for producer (API) and consumer (worker)
NS_ID=$(az eventhubs namespace show -g rg-claims-dev -n evhns-claims-dev --query id -o tsv)
az role assignment create --assignee-object-id $PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Azure Event Hubs Data Sender" --scope $NS_ID
```

Consumer apps get **Azure Event Hubs Data Receiver** on the hub and **Storage Blob Data Contributor** on the checkpoint container.

## 6. Producing and Consuming from .NET

Scenario: the Claims API emits a telemetry event for every claim status change (`claimId`, `hospitalId`, `status`, `amount`, `durationMs`). A worker reads the stream and updates a real-time dashboard.

### Producer: EventHubProducerClient

Package: `Azure.Messaging.EventHubs`.

```csharp
using Azure.Identity;
using Azure.Messaging.EventHubs;
using Azure.Messaging.EventHubs.Producer;

// Register once (thread-safe, keep as singleton)
builder.Services.AddSingleton(_ => new EventHubProducerClient(
    "evhns-claims-dev.servicebus.windows.net",
    "claims-telemetry",
    new DefaultAzureCredential()));

public sealed record ClaimTelemetry(int ClaimId, int HospitalId, string Status, decimal Amount, int DurationMs);

public class TelemetryPublisher(EventHubProducerClient producer)
{
    public async Task PublishAsync(IReadOnlyList<ClaimTelemetry> items, CancellationToken ct)
    {
        // Group by hospital so each hospital's events stay ordered in one partition
        foreach (var group in items.GroupBy(i => i.HospitalId))
        {
            using EventDataBatch batch = await producer.CreateBatchAsync(
                new CreateBatchOptions { PartitionKey = group.Key.ToString() }, ct);

            foreach (var item in group)
            {
                var data = new EventData(BinaryData.FromObjectAsJson(item));
                data.Properties["eventType"] = "ClaimStatusChanged";
                if (!batch.TryAdd(data))
                    throw new InvalidOperationException("Event too large for batch; split into a new batch.");
            }

            await producer.SendAsync(batch, ct);
        }
    }
}
```

For high-volume fire-and-forget sending, `EventHubBufferedProducerClient` batches and sends in the background.

### Consumer: EventProcessorClient with blob checkpoints

Package: `Azure.Messaging.EventHubs.Processor`. The processor balances partitions across all running instances (load balancing via ownership records in blob storage) and stores checkpoints there too.

```csharp
using Azure.Identity;
using Azure.Messaging.EventHubs;
using Azure.Messaging.EventHubs.Processor;
using Azure.Storage.Blobs;

public class TelemetryWorker(ILogger<TelemetryWorker> log, IDashboardStore dashboard) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var credential = new DefaultAzureCredential();
        var checkpoints = new BlobContainerClient(
            new Uri("https://stclaimsdocsdev.blob.core.windows.net/eh-checkpoints"), credential);

        var processor = new EventProcessorClient(
            checkpoints,
            consumerGroup: "analytics",
            fullyQualifiedNamespace: "evhns-claims-dev.servicebus.windows.net",
            eventHubName: "claims-telemetry",
            credential);

        var sinceCheckpoint = new Dictionary<string, int>();

        processor.ProcessEventAsync += async args =>
        {
            if (!args.HasEvent) return;
            var t = args.Data.EventBody.ToObjectFromJson<ClaimTelemetry>()!;
            await dashboard.RecordAsync(t, args.CancellationToken);

            // Checkpoint every 50 events per partition, not every event (each checkpoint is a blob write)
            var p = args.Partition.PartitionId;
            sinceCheckpoint[p] = sinceCheckpoint.GetValueOrDefault(p) + 1;
            if (sinceCheckpoint[p] >= 50)
            {
                await args.UpdateCheckpointAsync(args.CancellationToken);
                sinceCheckpoint[p] = 0;
            }
        };

        processor.ProcessErrorAsync += args =>
        {
            log.LogError(args.Exception, "Event Hubs error on partition {Partition} during {Operation}",
                args.PartitionId, args.Operation);
            return Task.CompletedTask;
        };

        await processor.StartProcessingAsync(stoppingToken);
        try { await Task.Delay(Timeout.Infinite, stoppingToken); }
        catch (TaskCanceledException) { }
        finally { await processor.StopProcessingAsync(); }
    }
}
```

Key points:

- Checkpointing less often = fewer storage writes but more **reprocessing** after a crash. Your handler must tolerate duplicates either way.
- Exceptions thrown inside `ProcessEventAsync` are **not** retried by the processor; catch and handle them yourself (log, write to a poison store).
- Run at most one active reader per partition per consumer group. Scale out by adding instances up to the partition count.
- Azure Functions has an **Event Hubs trigger** that does all of this (batching, checkpointing, scaling) for you: `[EventHubTrigger("claims-telemetry", Connection = "EventHubConnection", ConsumerGroup = "analytics")] EventData[] events`.

### Capture

Enable Capture to archive the raw stream to `stclaimsdocsdev/telemetry-archive` every N minutes or N MB. Useful for audits and batch analytics later (Synapse, Fabric, Databricks). Capture has its own cost on Standard.

## 7. Kafka Endpoint (Briefly)

Event Hubs exposes an **Apache Kafka-compatible endpoint** (Standard tier and above; check current docs). Existing Kafka producers and consumers can point at `evhns-claims-dev.servicebus.windows.net:9093` with SASL/OAuth config and work mostly unchanged. An event hub maps to a Kafka topic, a consumer group maps to a Kafka consumer group. Use it to migrate Kafka workloads without running Kafka yourself. Not every Kafka feature is supported; check the compatibility list before migrating.

## 8. Choosing: Service Bus vs Event Grid vs Event Hubs vs Storage Queues

| | Service Bus | Event Grid | Event Hubs | Storage Queues |
| --- | --- | --- | --- | --- |
| Model | Queue / topic (pull) | Pub/sub push (pull in namespaces) | Partitioned log / stream (pull) | Simple queue (pull) |
| Payload | Messages (commands, business data) | Small discrete events | High-volume telemetry | Simple work items |
| Ordering | FIFO with sessions | No | Per partition | No guarantee |
| Delivery | At least once; peek-lock, dead-letter queue | At least once; retries, dead-letter to blob | Consumer controls position; replay | At least once; visibility timeout |
| Throughput | High | High (per-event) | Very high (millions/s) | High, simple |
| Extras | Transactions, duplicate detection, scheduled messages, sessions | Filters, CloudEvents, Azure system events | Capture, Kafka endpoint, retention/replay | Cheapest, huge queue size |
| Message size (illustrative) | 256 KB Standard, larger on Premium | 1 MB per event | 1 MB per event (tier-dependent) | 64 KB |

**Use when:**

- **Service Bus**: a business command must be processed reliably, maybe in order, with retries and dead-lettering. `ClaimApproved` → send notification.
- **Event Grid**: react to state changes, especially Azure resource events, with filtering and fan-out. `BlobCreated` → scan document.
- **Event Hubs**: ingest a stream of telemetry or logs for analytics, with replay and multiple independent readers. Claim status telemetry → dashboard.
- **Storage Queues**: you need a simple, cheap queue and none of Service Bus's features (and you are already using the storage account).

They combine well: Event Grid can route events **into** Service Bus queues or Event Hubs; Event Hubs Capture lands data in Storage.

## 9. Security, Reliability and Cost

**Security**

- Use **Entra ID + managed identity** (`DefaultAzureCredential`) for publish and consume; disable local auth (SAS keys) where possible.
- Roles: `EventGrid Data Sender`, `Azure Event Hubs Data Sender` / `Data Receiver`.
- Event Grid can deliver to handlers using a **managed identity** (the system topic's identity sends to Service Bus/Event Hubs/Storage queues), so the destination can block keys.
- Private endpoints are available for custom topics/namespaces and for Event Hubs (tier-dependent). See "Networking Basics for Developers".
- Never put sensitive data (patient details) in event payloads if you don't need to; send the claim ID and let handlers fetch.

**Reliability**

- Always configure **dead-lettering** on Event Grid subscriptions and monitor the dead-letter container.
- Make every handler **idempotent** (store processed event IDs or use upserts).
- Event Hubs: plan partitions for peak parallelism; use auto-inflate (Standard) to absorb spikes.

**Cost notes (illustrative)**

- Event Grid basic charges per million operations (publishes, deliveries, retries); a modest app often costs very little. System topic events from Azure services are typically billed the same way.
- Event Hubs Standard bills per throughput unit-hour plus ingress events; Capture is extra. A namespace with 1 TU runs 24/7 whether you send events or not. Delete dev namespaces you are not using.
- Check the Azure pricing calculator; see "Cost Management & Avoiding Surprise Bills".

## 10. Common Mistakes

- Using Event Hubs as a work queue (no per-message completion or dead-letter; you only move a checkpoint).
- Using Event Grid for commands that must not be lost without configuring dead-lettering.
- Non-idempotent handlers that double-process on retries.
- Putting the whole document or large data in the event instead of a URL or ID.
- Choosing too few partitions on a tier where they cannot be increased later.
- Checkpointing every single event (slow and costly) or never checkpointing (full replay on restart).
- Sharing one consumer group between two different applications (they steal partitions from each other).
- A subscription filter on the wrong subject prefix (forgetting `/blobServices/default/containers/`), so no events arrive.
- Publishing the event before the database commit (handlers see a claim that doesn't exist yet).

## 11. Practice

1. **System topic to Function.** Create the `egst-claimsdocs-dev` system topic and a subscription that sends only `.pdf` `BlobCreated` events in `claim-documents` to a Function that logs the blob URL. Upload a PDF and a PNG; confirm only the PDF triggers.
   *Hint:* `--subject-begins-with /blobServices/default/containers/claim-documents/ --subject-ends-with .pdf`. Watch the Function's log stream or Application Insights traces.

2. **Dead-letter test.** Make the Function throw for claim 1007, set `--max-delivery-attempts 2`, upload `1007/bill.pdf`, and find the event in the `eventgrid-deadletter` container.
   *Hint:* dead-lettered events appear after retries are exhausted; the blob path includes the subscription name and date.

3. **Custom topic.** Publish `Claims.ClaimApproved` for claim 1002 from a console app using `EventGridPublisherClient` and `DefaultAzureCredential`, routed to the Service Bus queue `claim-approved`.
   *Hint:* give yourself `EventGrid Data Sender` on the topic; create a subscription with `--endpoint-type servicebusqueue --included-event-types Claims.ClaimApproved`.

4. **Telemetry stream.** Create `claims-telemetry` with 4 partitions, send 100 events with partition keys = hospital ID, and run two instances of the `EventProcessorClient` worker. Observe partitions split between them; stop one and watch the other take over.
   *Hint:* log `args.Partition.PartitionId` in the handler; ownership rebalances within about a minute.

5. **Choose the service.** For each, pick a service and justify: (a) send SMS when a claim is approved, (b) archive every API request for 30 days of analytics, (c) resize uploaded hospital logos, (d) process claims for the same policy strictly in order.
   *Answer:* (a) Service Bus queue, (b) Event Hubs with Capture, (c) Event Grid `BlobCreated`, (d) Service Bus sessions keyed by policy ID.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Events are facts; messages are commands. Events → Event Grid (discrete) or Event Hubs (streams); messages → Service Bus or Storage Queues.
- Event Grid is push-based, at least once, unordered, with filters, retries (default up to 30 attempts / 24 h, check docs) and blob dead-lettering.
- System topics carry Azure service events (e.g. `Microsoft.Storage.BlobCreated`); custom topics carry your app's events.
- Prefer the CloudEvents 1.0 schema for new subscriptions and publishers.
- Event Hubs is a partitioned log: ordering only within a partition, consumers track their own position via checkpoints, data is retained for replay.
- One consumer group per downstream application; partitions cap parallelism per consumer group.
- `EventProcessorClient` handles load balancing and checkpoints in blob storage; the Functions Event Hubs trigger does this for you.
- Use managed identity and RBAC roles; disable SAS/access keys where possible.
- Handlers must be idempotent in every event system.

**Cheat sheet**

```bash
# Event Grid: system topic + filtered subscription to a Function
az eventgrid system-topic create -g rg-claims-dev -n egst-claimsdocs-dev -l centralindia \
  --topic-type Microsoft.Storage.StorageAccounts --source $STORAGE_ID
az eventgrid system-topic event-subscription create -g rg-claims-dev --system-topic-name egst-claimsdocs-dev \
  -n sub-scan-documents --endpoint-type azurefunction --endpoint $FUNC_ID \
  --included-event-types Microsoft.Storage.BlobCreated \
  --subject-begins-with /blobServices/default/containers/claim-documents/ \
  --event-delivery-schema cloudeventschemav1_0

# Event Grid custom topic
az eventgrid topic create -g rg-claims-dev -n egt-claims-dev -l centralindia --input-schema cloudeventschemav1_0

# Event Hubs
az eventhubs namespace create -g rg-claims-dev -n evhns-claims-dev -l centralindia --sku Standard
az eventhubs eventhub create -g rg-claims-dev --namespace-name evhns-claims-dev -n claims-telemetry --partition-count 4
az eventhubs eventhub consumer-group create -g rg-claims-dev --namespace-name evhns-claims-dev --eventhub-name claims-telemetry -n analytics
```

```csharp
// Event Grid publish
var eg = new EventGridPublisherClient(new Uri(topicEndpoint), new DefaultAzureCredential());
await eg.SendEventAsync(new CloudEvent("/claims-api", "Claims.ClaimApproved", new { ClaimId = 1002 }));

// Event Grid trigger (isolated worker)
[Function("ScanDocument")] public Task Run([EventGridTrigger] CloudEvent e) { /* ... */ }

// Event Hubs produce
var producer = new EventHubProducerClient("evhns-claims-dev.servicebus.windows.net", "claims-telemetry", new DefaultAzureCredential());
using var batch = await producer.CreateBatchAsync(new CreateBatchOptions { PartitionKey = "3" });
batch.TryAdd(new EventData(BinaryData.FromObjectAsJson(telemetry)));
await producer.SendAsync(batch);

// Event Hubs consume
var processor = new EventProcessorClient(checkpointContainer, "analytics", fqns, "claims-telemetry", new DefaultAzureCredential());
processor.ProcessEventAsync += async a => { /* handle */ await a.UpdateCheckpointAsync(); };
processor.ProcessErrorAsync += a => Task.CompletedTask;
await processor.StartProcessingAsync();
```

**Checklist**

- [ ] Explain events vs messages and discrete events vs streams
- [ ] Create a system topic and a filtered subscription for `BlobCreated` in `claim-documents`
- [ ] Configure retry policy and dead-letter destination on a subscription
- [ ] Write an idempotent Event Grid-triggered Function using `CloudEvent`
- [ ] Publish custom CloudEvents from the Claims API with managed identity
- [ ] Create an event hub with partitions and a dedicated consumer group
- [ ] Produce batches with partition keys and consume with `EventProcessorClient` + blob checkpoints
- [ ] Choose between Service Bus, Event Grid, Event Hubs and Storage Queues for a scenario

**Interview questions (short answers)**

1. **Event vs message?** An event is a notification of a fact with no expectation about the consumer; a message is data or a command that a specific consumer is expected to process.
2. **When do you use Event Grid?** To react to discrete state changes (Azure resource events or your own) with push delivery, filtering and fan-out.
3. **System topic vs custom topic?** System topics publish built-in Azure service events; custom topics are endpoints for your own application events.
4. **What happens if an Event Grid handler fails?** Event Grid retries with exponential backoff until max attempts or TTL is reached, then dead-letters the event if a destination is configured, otherwise drops it.
5. **Does Event Grid guarantee ordering or exactly-once delivery?** Neither; it is at least once and unordered, so handlers must be idempotent.
6. **Why prefer CloudEvents?** It is an open CNCF standard schema, portable across platforms and supported by SDKs and tooling.
7. **What is a partition in Event Hubs?** An ordered, append-only sequence of events; ordering is guaranteed only within a partition and partitions define read parallelism.
8. **What is a consumer group?** An independent view of the stream with its own checkpoints, so multiple applications can read the same data at their own pace.
9. **What is checkpointing?** Saving the last processed offset per partition (in blob storage) so a restarted consumer resumes from there.
10. **What is a throughput unit?** The Standard-tier capacity unit for ingress/egress (historically about 1 MB/s in, 2 MB/s out); Premium uses processing units.
11. **What is Event Hubs Capture?** Automatic archiving of the stream to Blob Storage or Data Lake for batch analytics.
12. **Can Kafka clients use Event Hubs?** Yes, via the Kafka-compatible endpoint on supported tiers, usually with only configuration changes.
13. **Event Hubs vs Service Bus?** Event Hubs streams high-volume telemetry with replay; Service Bus delivers business messages with per-message settlement, sessions, transactions and dead-letter queues.
14. **How do you avoid losing an event when the DB commit succeeds but publishing fails?** Use the transactional outbox pattern.
15. **How do you secure publishing?** Managed identity with `EventGrid Data Sender` / `Azure Event Hubs Data Sender` roles, disable local (key) auth, and use private endpoints where required.
