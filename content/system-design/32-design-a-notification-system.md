# Design a Notification System

A notification system delivers messages to users over email, SMS, mobile push and in-app channels, on behalf of many internal services. This case study uses a health insurance claims platform as the running example: when a claim moves from Submitted to Under Review to Approved or Rejected, the policyholder and the hospital should be told, on the right channels, exactly once, without spamming them.

## 1. Requirements

**Functional**
- Internal services send notification requests: "claim 1007 approved for user 42".
- Channels: **email, SMS, push (iOS/Android), in-app** (bell icon inbox).
- **Templates** with variables and localisation (English, Hindi, Marathi...).
- **User preferences**: per channel and per category (claim updates, payments, marketing), quiet hours, opt-outs and unsubscribe links.
- **Priority**: OTPs and claim decisions are urgent; newsletters are not.
- **Scheduling** (send at 9 am local time) and **batching/digests** (one daily summary instead of 20 emails).
- **Delivery tracking**: queued, sent, delivered, opened, failed, bounced.
- Retries, deduplication, per-user rate limits.

**Non-functional**
- At-least-once delivery from our side with **effective deduplication** so users rarely see duplicates.
- Urgent notifications delivered within seconds; bulk can take minutes to hours.
- Highly available ingestion: producers must never block on providers.
- Provider-agnostic: swap or fail over between email/SMS providers.
- Compliance: honour opt-outs (legally required for marketing in many places), keep PII out of logs, retention limits.

**Clarifying questions**
- Transactional only, or marketing too? (both, with different priorities and rules)
- Do we need guaranteed exactly-once? (impossible end to end with external providers; aim for idempotent at-least-once)
- Are notifications triggered by events (claim status changed) or explicit API calls? (both)
- Do we need delivery receipts and analytics? (yes)

## 2. Capacity Estimation

```text
Users and events
  registered users                         = 10M
  claims per day                           = 200K
  status changes per claim (lifetime)      = ~5   -> 1M claim events/day
  channels per claim event (avg)           = 2    -> 2M transactional notifications/day
  OTP / payment / reminders                = 1M/day
  marketing + digests                      = 10M/day (one per user, batched)
  total                                    = ~13M notifications/day

Throughput
  average = 13,000,000 / 86,400 ~ 150 /s
  marketing burst: 10M in a 2-hour window = 10,000,000 / 7,200 ~ 1,390 /s
  transactional peak (x5 average of 3M/day): 3,000,000 / 86,400 x 5 ~ 174 /s
  design target: ~2,000 /s sustained into the pipeline

Storage (notification log / status)
  ~1 KB per notification record (ids, channel, template, status history, no full body)
  13M x 1 KB = 13 GB/day -> 13 x 365 ~ 4.7 TB/year
  keep 90 days hot (~1.2 TB), archive the rest to blob storage

In-app inbox
  10M users x 50 recent items x 500 B = 250 GB
```

Takeaway: volume is moderate; the hard parts are **reliability, deduplication, preferences, priorities and provider limits**.

## 3. API Design

```http
POST /api/v1/notifications
Authorization: Bearer <service token>
Idempotency-Key: claim-1007-status-approved-v3
Content-Type: application/json

{
  "userId": "42",
  "category": "claim_updates",
  "template": "claim_status_changed",
  "priority": "high",
  "data": { "claimId": "1007", "status": "Approved", "amount": "45000", "currency": "INR" },
  "channels": ["push", "email", "in_app"],
  "sendAt": null
}

202 Accepted
{ "notificationId": "ntf_01JDX8K3...", "status": "queued" }
```

```http
GET  /api/v1/notifications/ntf_01JDX8K3...          -> status per channel
GET  /api/v1/users/42/inbox?cursor=...&limit=20      -> in-app inbox
POST /api/v1/users/42/inbox/read                     { "ids": ["ntf_..."] }
PUT  /api/v1/users/42/preferences                    { "claim_updates": { "sms": false, "email": true } }
POST /webhooks/providers/sendgrid                    -> delivery events from providers
```

`202 Accepted` because sending is asynchronous. The `Idempotency-Key` lets producers retry safely.

## 4. Data Model

```sql
CREATE TABLE notification (
    notification_id   VARCHAR(32)  PRIMARY KEY,      -- ULID, time-ordered
    idempotency_key   VARCHAR(128) NOT NULL UNIQUE,
    user_id           BIGINT       NOT NULL,
    category          VARCHAR(32)  NOT NULL,
    template_id       VARCHAR(64)  NOT NULL,
    priority          SMALLINT     NOT NULL,
    payload_json      TEXT         NOT NULL,         -- template variables (minimal PII)
    send_at           TIMESTAMP    NULL,
    created_at        TIMESTAMP    NOT NULL
);

CREATE TABLE delivery (
    notification_id   VARCHAR(32)  NOT NULL,
    channel           VARCHAR(16)  NOT NULL,         -- email | sms | push | in_app
    status            VARCHAR(16)  NOT NULL,         -- queued, sent, delivered, opened, failed, bounced, suppressed
    provider          VARCHAR(32)  NULL,
    provider_msg_id   VARCHAR(128) NULL,
    attempts          INT          NOT NULL DEFAULT 0,
    last_error        VARCHAR(512) NULL,
    updated_at        TIMESTAMP    NOT NULL,
    PRIMARY KEY (notification_id, channel)
);

CREATE TABLE user_preference (
    user_id    BIGINT      NOT NULL,
    category   VARCHAR(32) NOT NULL,
    channel    VARCHAR(16) NOT NULL,
    enabled    BOOLEAN     NOT NULL,
    PRIMARY KEY (user_id, category, channel)
);

CREATE TABLE device_token (
    user_id    BIGINT       NOT NULL,
    token      VARCHAR(512) NOT NULL,
    platform   VARCHAR(8)   NOT NULL,                -- ios | android | web
    last_seen  TIMESTAMP    NOT NULL,
    PRIMARY KEY (user_id, token)
);
```

Templates are versioned documents:

```json
{
  "id": "claim_status_changed",
  "version": 4,
  "locales": {
    "en": { "push": { "title": "Claim {{claimId}} {{status}}", "body": "Tap to view details." },
            "email": { "subject": "Your claim {{claimId}} is {{status}}", "htmlRef": "blob://templates/claim_status_v4_en.html" },
            "sms": "Claim {{claimId}} is {{status}}. Details in the app." }
  }
}
```

Keep PHI out of SMS and push text (lock screens are visible to others): say "Claim 1007 approved", not the diagnosis.

The **in-app inbox** is a per-user, time-ordered list: a wide-column or document store (Cosmos DB partitioned by `userId`, Cassandra keyed by `(user_id, created_at)`), with an unread counter in Redis.

## 5. High-Level Design

```mermaid
graph LR
    CS["Claims service"] -->|"ClaimStatusChanged event"| Bus["Event bus"]
    Other["Other services"] --> API["Notification API"]
    Bus --> API
    API --> Dedup[("Idempotency store")]
    API --> Pref["Preference + template service"]
    API --> Sched["Scheduler / digest"]
    API --> QH["High priority queues"]
    API --> QL["Low priority queues"]
    Sched --> QL
    QH --> EW["Email workers"]
    QH --> SW["SMS workers"]
    QH --> PW["Push workers"]
    QH --> IW["In-app workers"]
    QL --> EW
    EW --> EP["Email provider"]
    SW --> SP["SMS gateway"]
    PW --> PP["FCM / APNs"]
    IW --> Inbox[("Inbox store")]
    EP -->|"webhooks"| Track["Tracking service"]
    Track --> Log[("Delivery log")]
```

**Flow for a claim decision:**
1. Claims service commits the status change and writes a `ClaimStatusChanged` event via the **outbox pattern** (see Distributed Transactions: Saga & Outbox) to Service Bus / Kafka.
2. Notification API (or a consumer) builds a notification with idempotency key `claim-1007-status-Approved`. Duplicate → return the existing id.
3. It loads **user preferences** (cached) and drops disabled channels (recorded as `suppressed`), checks quiet hours and per-user rate limits.
4. Renders templates per channel and locale (or defers rendering to workers).
5. Enqueues one message **per channel** onto that channel's queue at the right priority, or hands it to the scheduler if `sendAt` is in the future or it belongs in a digest.
6. Channel workers call providers, record `sent` with the provider message id, retry transient failures, and dead-letter permanent ones.
7. Providers call back with delivered/bounced/opened; the tracking service updates the delivery log.

## 6. Deep Dives

### 6.1 Priority queues per channel

- Separate queues per **channel** isolate failures: an SMS provider outage must not block emails.
- Separate queues per **priority** (high: OTP, claim decisions; normal: reminders; low: marketing/digests) stop a 10M newsletter from delaying an OTP.
- Workers poll high priority first or have dedicated worker pools per priority (simpler and more predictable than strict priority polling).
- Azure: Service Bus queues per channel/priority (sessions or partitions as needed); AWS: SQS queues; Kafka: topics per channel with separate consumer groups. Kafka has no per-message priority, so use separate topics.
- Workers respect **provider throughput limits** (per-second send limits on email/SMS accounts) with a token bucket per provider account.

### 6.2 Third-party providers and failover

| Channel | Example providers (check current offerings and limits) | Notes |
| --- | --- | --- |
| Email | Azure Communication Services Email, SendGrid, Amazon SES, Mailgun | SPF, DKIM, DMARC on your domain; manage bounces and complaints; dedicated IPs warm-up for volume |
| SMS | Azure Communication Services SMS, Twilio, Amazon SNS, local SMS gateways | Country rules vary (in India, DLT registration of sender ids and templates for commercial SMS); cost per message; delivery receipts may be delayed or missing |
| Push | Firebase Cloud Messaging (Android, web, also iOS via APNs), Apple Push Notification service, Azure Notification Hubs as an abstraction | Device tokens expire; remove tokens on "unregistered" responses; payload size limits |
| In-app | Your own store + real-time push over WebSocket/SignalR when online | Source of truth for the inbox |

- Wrap each provider behind an interface (`IEmailSender`) so you can route by country, cost or health.
- **Failover**: if provider A errors or times out above a threshold (circuit breaker), route to provider B. Beware duplicates: a timeout does not mean the first provider did not send.
- Store the `provider_msg_id` to correlate webhooks.

### 6.3 Retries, dead letters, deduplication and idempotency

```mermaid
sequenceDiagram
    participant Q as Channel queue
    participant W as Email worker
    participant D as Delivery log
    participant P as Email provider
    Q->>W: Message (notificationId, channel)
    W->>D: Already sent for this id and channel?
    D-->>W: No
    W->>P: Send (with idempotency or custom id header if supported)
    P-->>W: 202 Accepted, provider id
    W->>D: status = sent, provider id
    W->>Q: Complete message
    Note over W,Q: Transient error: abandon, retry with backoff. Permanent error or max attempts: dead-letter
```

- **Deduplication layers**: (1) producer idempotency key → unique constraint on `notification.idempotency_key`; (2) worker checks `delivery(notification_id, channel)` before sending, because queues are at-least-once; (3) provider idempotency where offered.
- Narrow window remains: worker sends, crashes before recording `sent`, message is redelivered. Mark `sending` with a timestamp before calling the provider; on redelivery within a short window, check the provider's API (or accept a rare duplicate for non-critical channels).
- **Retry policy**: exponential backoff with jitter for 5xx, timeouts and 429 from providers; no retry for 4xx validation errors, invalid numbers, hard bounces, unregistered push tokens.
- **Dead-letter queue** after N attempts; dashboards and alerts on DLQ depth; a replay tool after fixes.
- **Time-to-live**: an OTP older than 5 minutes is useless; drop expired messages instead of retrying forever.

```csharp
public async Task HandleAsync(ChannelMessage msg, CancellationToken ct)
{
    // claim the (notification, channel) pair; returns false if already sent or in progress
    if (!await deliveries.TryMarkSendingAsync(msg.NotificationId, msg.Channel, ct)) return;

    if (msg.ExpiresAt < DateTimeOffset.UtcNow)
    {
        await deliveries.SetStatusAsync(msg.NotificationId, msg.Channel, "expired", ct);
        return;
    }

    var result = await emailSender.SendAsync(msg, ct);          // throws on transient errors -> broker retries
    await deliveries.SetSentAsync(msg.NotificationId, msg.Channel, result.ProviderMessageId, ct);
}
```

### 6.4 Preferences, rate limiting per user, scheduling and digests

- **Preference check** happens before enqueueing (cheap) and again at send time for long-delayed messages (the user may have opted out since).
- Mandatory transactional categories (OTP, legally required notices) may ignore marketing opt-outs; marketing must honour them and include unsubscribe links (List-Unsubscribe headers for email).
- **Per-user rate limits**: e.g. at most 3 push notifications per hour per user except high priority; excess goes to the digest or is dropped. Implement with a Redis counter per `user:channel`.
- **Quiet hours** in the user's time zone: non-urgent messages are delayed until morning.
- **Scheduler**: store scheduled notifications in a table indexed by `send_at`; a scheduler polls due items (`WHERE send_at <= now`) in partitions and enqueues them; or use broker scheduled delivery (Service Bus scheduled messages, SQS delay up to a limit).
- **Digests**: low-priority items for a user go into a digest buffer (`digest:{userId}` list); a daily job renders one email per user ("3 updates on your claims this week").

### 6.5 Tracking delivery status

- States: `queued → sending → sent → delivered → opened/clicked`, or `failed / bounced / suppressed / expired`.
- Providers report via **webhooks**: verify signatures, process idempotently (same event may arrive twice), handle out-of-order events (do not move `delivered` back to `sent`).
- Push "delivered" is often unknown; in-app "read" is tracked by our own API.
- Feed status events to analytics (Event Hubs/Kafka) for delivery rate per provider and template; hard bounces and complaints update a **suppression list** so we stop sending to bad addresses.

## 7. Scaling & Bottlenecks

- **Ingestion**: stateless API instances behind a load balancer; the event bus absorbs bursts.
- **Workers**: scale per channel queue depth (KEDA on AKS, Container Apps scale rules, Azure Functions). The real ceiling is usually **provider rate limits**, not our compute; spread across provider accounts or providers.
- **Marketing blasts**: generate fan-out in batches (segments of 10K users) rather than one giant job; throttle enqueue rate so transactional traffic keeps priority.
- **Preference lookups**: cache in Redis or in-process with short TTL; batch-load for bulk sends.
- **Delivery log**: partition by notification id or time; TTL old data; archive to blob storage.
- **Inbox**: partition by user; cap stored items per user; unread count in Redis.
- **Multi-region**: run workers in each region with region-local queues; keep preferences replicated; avoid double sends during failover by keeping the idempotency store authoritative.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Notes |
| --- | --- | --- | --- |
| Trigger | Producers call API | Notification service subscribes to domain events | Events decouple producers; API gives explicit control. Support both |
| Rendering | At ingestion | In channel worker | Worker rendering picks up template fixes; ingestion rendering simplifies workers |
| Queues | One queue for all | Per channel and priority | Per channel and priority isolates failures and delays |
| Delivery semantics | At-most-once (no retries) | At-least-once + dedup | At-least-once + idempotency for anything important |
| Provider | Single | Multiple with routing | Multiple for resilience and cost; more integration work |
| Build vs buy | Own pipeline | Managed (Azure Notification Hubs, SNS, Braze, OneSignal) | Buy for push fan-out; keep preferences and audit in-house |
| Scheduling | Broker delayed messages | Scheduler table + poller | Table handles long delays, cancellation and digests |

## 9. How to Present This in an Interview

```text
0-5 min    Requirements: 4 channels, templates, preferences, priority, scheduling, tracking; claim example
5-9 min    Estimation: ~13M/day, ~150/s avg, ~1.4K/s marketing burst, ~4.7 TB/year log
9-14 min   API: POST /notifications (202, Idempotency-Key), inbox, preferences, provider webhooks
14-22 min  Diagram: event bus -> notification API -> per channel/priority queues -> workers -> providers
22-37 min  Deep dives: dedup and idempotency, retries/DLQ, priority isolation, preferences + digests
37-42 min  Scaling: provider limits, marketing fan-out, tracking webhooks
42-45 min  Trade-offs and monitoring (DLQ depth, delivery rate per provider, latency for OTP)
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- Accept requests asynchronously (202) and fan out to per-channel, per-priority queues.
- Exactly-once is not possible with external providers; use idempotency keys, a delivery log check and provider idempotency where available.
- Preferences and opt-outs are checked before enqueue and again at send time.
- Retries with backoff for transient errors, no retries for permanent ones, DLQ with alerts and replay, TTL for time-sensitive messages.
- Providers are behind interfaces with circuit breakers and failover; their rate limits are the real bottleneck.
- Keep PHI out of SMS and push text; link back to the authenticated app.
- Track delivery via signed, idempotent webhooks and maintain a suppression list.

**Cheat sheet**
```text
Ingest      POST /notifications -> 202, Idempotency-Key, or consume domain events (outbox)
Pipeline    dedup -> preferences/quiet hours/user limits -> render -> queue[channel][priority]
Workers     check delivery log -> mark sending -> provider -> mark sent -> complete
Retries     backoff + jitter on 5xx/429/timeout; none on 4xx/hard bounce; DLQ after N
Providers   email: ACS/SendGrid/SES; SMS: ACS/Twilio/local; push: FCM/APNs/Notification Hubs
Schedule    send_at table + poller; digests buffered per user, sent by daily job
Tracking    webhooks -> status log; bounces -> suppression list; monotonic status updates
Privacy     no PHI on lock screens; minimal PII in logs; retention limits
```

**Checklist**
- [ ] List channels, categories and priorities
- [ ] Estimate daily volume, peak rate and storage
- [ ] Define the notification API with idempotency
- [ ] Draw per-channel, per-priority queues and workers
- [ ] Explain dedup across producer, queue and provider
- [ ] Define retry, DLQ and TTL rules
- [ ] Show where preferences, quiet hours and per-user limits apply
- [ ] Describe scheduling and digests
- [ ] Describe delivery tracking with webhooks

**Interview questions (short answers)**

1. **How do you avoid sending the same claim update twice?** Idempotency key derived from the event (claim id + status + version), unique constraint, and a per-channel delivery check in workers.
2. **Why separate queues per channel?** Failures and throughput limits differ by provider; isolation stops an SMS outage from delaying email and push.
3. **How do you make OTPs fast during a marketing blast?** Separate high-priority queues and worker pools, throttled marketing enqueue, and provider capacity reserved for transactional traffic.
4. **What if the email provider is down?** Circuit breaker opens, messages stay queued or route to a secondary provider; alert; replay from DLQ after recovery.
5. **How do you handle a user who opted out after a message was queued?** Re-check preferences at send time and mark the delivery as suppressed.
6. **How do you implement digests?** Low-priority items go into a per-user buffer; a scheduled job aggregates and sends one message per user, then clears the buffer.
7. **How do you track delivery?** Store provider message ids, receive signed webhooks, update status idempotently and monotonically, and publish events for analytics.
8. **How do you manage push device tokens?** Store per user and platform, update on app start, delete when FCM/APNs report them invalid or unregistered.
9. **Where do templates live?** Versioned in a template store with per-locale, per-channel variants; workers render with variables and fall back to a default locale.
10. **How do you rate limit per user?** Redis counters per user and channel with category exceptions; excess goes to digest or is dropped for low-priority messages.
11. **What should a claim-status SMS contain?** Claim id and status only, no medical details, with a link into the authenticated app.
12. **How do you scale to 10x?** Add worker instances per queue, more provider accounts or providers, partition the delivery log, and batch marketing fan-out.
