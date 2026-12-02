# Design a Chat System

This case study designs a WhatsApp/Slack-style chat service with 1:1 and group conversations, online presence, read receipts, ordered and reliable delivery, offline delivery via push notifications and media sharing. The core challenges are holding millions of long-lived connections, routing messages to the right connection server, and storing a huge, append-only message history.

## 1. Requirements

**Functional**
- 1:1 chat and group chat (up to, say, 500 members).
- Send text; share images, video and documents.
- Message history synced across a user's devices (phone, web, desktop).
- **Delivery states**: sent (server accepted), delivered (reached recipient device), read.
- **Online presence** and "last seen"; typing indicators.
- Push notifications when the recipient is offline.

**Non-functional**
- Real-time: message delivered to an online recipient in under ~200–500 ms.
- **No message loss** once the server acknowledged it; duplicates are suppressed.
- **Ordering**: messages within a conversation appear in the same order for all participants.
- High availability; chat must work during partial outages.
- Scale: tens of millions of concurrent connections.
- Security: TLS everywhere; optional end-to-end encryption.

**Clarifying questions**
- Max group size? (500; large channels/broadcasts are a different fan-out problem)
- How long is history stored? (forever, or until the user deletes)
- Multi-device support? (yes, which affects receipts and E2EE)
- Do we need search over message history? (out of scope unless asked; incompatible with E2EE server-side)

## 2. Capacity Estimation

```text
Users and messages
  DAU                                  = 50M
  messages sent per user per day       = 40
  messages/day = 50M x 40              = 2B
  average send rate = 2,000,000,000 / 86,400 ~ 23,150 msg/s
  peak (x3)                            ~ 70,000 msg/s

Fan-out (deliveries)
  assume 80% 1:1 (1 recipient), 20% group (avg 20 recipients)
  deliveries per message = 0.8 x 1 + 0.2 x 20 = 4.8
  delivery rate at peak = 70,000 x 4.8 ~ 336,000 deliveries/s

Storage
  message record ~ 200 B (ids, timestamps, text avg ~100 B, metadata)
  2B x 200 B = 400 GB/day
  per year = 400 GB x 365 = 146 TB  (x3 replication ~ 438 TB raw)
  media: assume 5% of messages carry media of ~200 KB
    2B x 0.05 x 200 KB = 100M x 200 KB = 20 TB/day in blob storage

Connections
  peak concurrent online = 20% of DAU = 10M connections
  connections per gateway server ~ 50K-100K (depends on memory, TLS, runtime; load test)
  10M / 50K = 200 servers (100 at 100K)

Presence heartbeats
  10M online / 30 s interval = ~333,000 heartbeats/s -> keep presence in memory/Redis, not a database
```

Takeaway: the system is **write-heavy and connection-heavy**. Storage grows by ~146 TB/year of text alone, so choose a store built for append-heavy, time-ordered data.

## 3. API Design

Real-time traffic uses a **WebSocket** connection; REST is used for history, uploads and management.

```http
GET /ws?deviceId=d-9f2  (Upgrade: websocket, Authorization: Bearer <token>)
```

Frames over the socket (JSON shown; production systems often use protobuf):

```json
{ "type": "send", "clientMsgId": "c-7f1e-0001", "conversationId": "conv_123", "body": "Is my claim approved?", "sentAt": "2026-12-02T10:15:00Z" }
{ "type": "ack", "clientMsgId": "c-7f1e-0001", "messageId": "m_000184", "seq": 184 }
{ "type": "message", "conversationId": "conv_123", "messageId": "m_000185", "seq": 185, "from": "u_77", "body": "Yes, approved this morning." }
{ "type": "receipt", "conversationId": "conv_123", "upToSeq": 185, "state": "read" }
{ "type": "presence", "userId": "u_77", "status": "online" }
```

```http
GET  /api/v1/conversations?cursor=...                         -> user's conversation list
GET  /api/v1/conversations/conv_123/messages?beforeSeq=184&limit=50
POST /api/v1/conversations                                   { "type": "group", "members": ["u_1","u_2"] }
POST /api/v1/media/uploads                                   -> returns a pre-signed upload URL
```

## 4. Data Model

**Messages** in a wide-column store (Cassandra, ScyllaDB) or Cosmos DB, **partitioned by conversation and ordered by sequence**:

```sql
-- Cassandra CQL
CREATE TABLE messages (
    conversation_id  text,
    bucket           int,          -- e.g. month number, keeps partitions bounded
    seq              bigint,       -- per-conversation monotonic sequence
    message_id       text,
    sender_id        text,
    body             text,         -- or ciphertext for E2EE
    media_ref        text,
    created_at       timestamp,
    PRIMARY KEY ((conversation_id, bucket), seq)
) WITH CLUSTERING ORDER BY (seq DESC);
```

- Reading the latest 50 messages is one partition, one sequential slice.
- `bucket` stops very active conversations from creating huge partitions.
- In **Cosmos DB**: container partitioned by `/conversationId` (hierarchical partition keys can add a time bucket), item id = `messageId`, `seq` in the document, TTL if retention applies.

**Other data**

| Data | Store | Key |
| --- | --- | --- |
| Conversations and members | SQL or document DB | `conversation_id`; members table indexed by `user_id` |
| User inbox (conversation list with last message, unread count) | Wide-column / Cosmos DB | partition `user_id`, sorted by last activity |
| Read pointers | Same as inbox | `(conversation_id, user_id) -> last_read_seq` |
| Connection registry | Redis | `conn:{userId} -> {deviceId: gatewayId}` |
| Presence | Redis with TTL | `presence:{userId} -> online, lastSeen` |
| Undelivered queue per device | Store or stream | `(user_id, device_id) -> pending seqs` |
| Media | Blob Storage / S3 | `media/{conversationId}/{mediaId}` |

Read receipts are stored as a **pointer** (last read seq per member), not one row per message per user, which would explode for groups.

## 5. High-Level Design

```mermaid
graph LR
    A["User A devices"] -->|"WebSocket"| LB["L4/L7 load balancer"]
    B["User B devices"] -->|"WebSocket"| LB
    LB --> G1["Gateway server 1"]
    LB --> G2["Gateway server 2"]
    G1 --> CS["Chat service"]
    G2 --> CS
    CS --> Seq["Sequence allocator"]
    CS --> MS[("Message store")]
    CS --> Reg[("Connection registry + presence (Redis)")]
    CS --> Bus["Message bus"]
    Bus --> G1
    Bus --> G2
    Bus --> Push["Push notification service"]
    Push --> FCM["FCM / APNs"]
    A --> Blob[("Blob storage for media")]
```

**Send flow (A to B):**
1. A's device sends `send` with a `clientMsgId` over its WebSocket to gateway G1.
2. G1 forwards to the chat service, which checks membership, assigns the conversation's next `seq`, and persists the message (dedup on `clientMsgId`).
3. Chat service acks A (`sent`, single tick).
4. It looks up B's devices in the connection registry. B is on G2: publish to G2's channel (Redis pub/sub, Service Bus/Kafka partition, or a direct gRPC call).
5. G2 pushes the message down B's socket; B's device acks; the chat service records `delivered` and forwards the receipt to A (double tick).
6. If B has no live connection, the message stays in B's pending queue and the push service sends a notification.

```mermaid
sequenceDiagram
    participant A as Device A
    participant G1 as Gateway 1
    participant C as Chat service
    participant DB as Message store
    participant R as Registry
    participant G2 as Gateway 2
    participant B as Device B
    A->>G1: send(clientMsgId, body)
    G1->>C: forward
    C->>DB: persist with seq 185
    C-->>A: ack sent (seq 185)
    C->>R: where is user B?
    R-->>C: gateway 2
    C->>G2: deliver seq 185
    G2->>B: message seq 185
    B-->>G2: delivered ack
    G2->>C: delivered
    C-->>A: receipt delivered
```

## 6. Deep Dives

### 6.1 WebSocket gateway layer and connection registry

- Gateways hold connections and do little else: authenticate on connect, heartbeat, forward frames, push outbound messages. Keeping them thin means a deploy or crash only drops sockets, which clients reconnect.
- **Connection registry** (Redis): on connect `HSET conn:{userId} {deviceId} {gatewayId}` with expiry refreshed by heartbeats; on disconnect remove. The chat service uses it to route.
- Each gateway subscribes to its own channel (`gw:{gatewayId}`) for messages to deliver.
- Load balancer: L4 or L7 with WebSocket support (Azure Application Gateway / Front Door support WebSockets; check idle timeout limits). Sticky sessions are not needed once the socket is established; reconnects can land anywhere.
- Graceful drain on deploy: stop accepting, tell clients to reconnect elsewhere with jitter to avoid a thundering herd.

**.NET angle:** ASP.NET Core **SignalR** handles WebSockets with fallbacks, groups and reconnection. Scaling SignalR across servers needs a backplane (Redis) or **Azure SignalR Service**, which holds the client connections for you; your app servers become stateless hubs that send to users or groups via the service. This removes the need to run your own gateway fleet and connection registry for many workloads (check connection-unit limits and pricing in current docs).

```csharp
public class ChatHub(IChatService chat) : Hub
{
    public async Task Send(SendMessage cmd)
    {
        var userId = Context.UserIdentifier!;
        var saved = await chat.PersistAsync(userId, cmd);              // seq assigned, dedup on ClientMsgId
        await Clients.Caller.SendAsync("ack", new { cmd.ClientMsgId, saved.MessageId, saved.Seq });
        await Clients.Group(cmd.ConversationId).SendAsync("message", saved);   // works across servers via Azure SignalR Service
    }

    public override async Task OnConnectedAsync()
    {
        foreach (var convId in await chat.GetConversationIdsAsync(Context.UserIdentifier!))
            await Groups.AddToGroupAsync(Context.ConnectionId, convId);
        await base.OnConnectedAsync();
    }
}
```

(For users in thousands of conversations, adding the connection to every group on connect gets expensive; route per user instead and look up members on send.)

### 6.2 Message ordering and delivery guarantees

- **Ordering**: client timestamps are unreliable (clock skew). The server assigns a **per-conversation monotonic `seq`** at persist time. Clients sort by `seq`, never by timestamp.
- Allocating `seq`: route all writes for a conversation to one partition owner (e.g. a Kafka partition keyed by conversation, or an atomic Redis `INCR seq:{conversationId}`, or a conditional update on a conversation row). Global ordering across conversations is not needed.
- **At-least-once + idempotency**: the client retries a send until acked; the server dedups by `(conversationId, clientMsgId)`. The recipient dedups by `messageId`/`seq`.
- **Gap detection and sync**: each device stores the last `seq` it has per conversation. On reconnect or when it sees seq 190 after 185, it fetches `?afterSeq=185`. This makes delivery reliable even if a push over the socket was lost.
- Persist **before** acking the sender, so an acked message is never lost.

### 6.3 Group fan-out

- Small groups (up to a few hundred): **fan-out on write to devices** — after persisting once, look up each member's connections and push. The message is stored once per conversation, not per member.
- Per-member state (unread count, last message in inbox) is updated asynchronously by consumers of the message bus.
- Large groups / channels (thousands+): do not push to every member's pending queue; online members get pushes, offline members **pull** on open (fan-out on read), similar to the news feed problem.
- Cache group membership (Redis) because it is read on every message.

### 6.4 Presence, receipts and offline delivery

**Presence**
- Heartbeat every ~30 s updates `presence:{userId}` with a TTL of ~60 s; expiry means offline, and `lastSeen` is written then.
- Publishing every presence change to all contacts is expensive (a user with 500 contacts). Strategies: push presence only to users currently viewing that conversation, subscribe on demand, and debounce flapping (mobile networks).
- Typing indicators are ephemeral: never persisted, best effort, throttled.

**Read receipts**
- Client sends `receipt {conversationId, upToSeq, state: read}`; the server updates `last_read_seq` for that member and notifies the sender(s).
- In groups, "read by all" = min of members' `last_read_seq`; show per-member details on demand.

**Offline delivery and push**
- If no live connection, the chat service publishes to the push service, which looks up device tokens and calls FCM/APNs (see Design a Notification System). Collapse multiple messages into one notification per conversation; respect mute settings.
- When the app opens, it connects and syncs by `afterSeq` for each conversation with unread messages (inbox shows which).

### 6.5 Media and end-to-end encryption

**Media via blob storage**
1. Client requests an upload URL; the server returns a short-lived **pre-signed URL / SAS token** to Blob Storage or S3.
2. Client uploads directly (large files never pass through chat servers); a function generates thumbnails and scans for malware.
3. Client sends a normal message with `media_ref`; recipients download through a CDN with signed, expiring URLs.

**End-to-end encryption (briefly)**
- With E2EE (Signal protocol: X3DH key agreement + Double Ratchet), the server stores and forwards **ciphertext only**; keys live on devices.
- The server manages public identity/pre-keys per device. Group E2EE uses sender keys or per-member encryption.
- Consequences: no server-side search, moderation or content-based push previews; multi-device and backup become harder (each device has keys). Many enterprise chat products use TLS + encryption at rest instead, so the server can index and apply compliance retention.

## 7. Scaling & Bottlenecks

- **Connections**: horizontal gateway fleet or Azure SignalR Service; tune OS limits (file descriptors, ephemeral ports), memory per connection, TLS offload.
- **Message store**: Cassandra/Scylla or Cosmos DB scale writes linearly with partitions; partition key `(conversation_id, bucket)` spreads load. Watch hot partitions for very busy groups.
- **Routing bus**: Redis pub/sub per gateway works up to a point; at larger scale use Kafka/Event Hubs partitioned by gateway or user, or direct gRPC between chat service and gateways.
- **Registry and presence**: Redis cluster sharded by user id; presence updates are the highest-volume writes, so keep them in memory with TTLs.
- **Multi-region**: users connect to the nearest region; a conversation has a home region for `seq` allocation (or use a globally ordered store). Cross-region delivery goes over the inter-region bus. Cosmos DB multi-region writes is an option with conflict resolution considerations.
- **Reconnect storms**: after an outage, millions reconnect at once. Use exponential backoff with jitter on clients and admission control on gateways.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Notes |
| --- | --- | --- | --- |
| Transport | WebSocket | Long polling / SSE | WebSocket for bidirectional low latency; long polling as fallback (SignalR does this automatically) |
| Gateways | Self-managed fleet + Redis registry | Azure SignalR Service / managed pub-sub (Web PubSub) | Managed removes connection ops; self-managed gives control and cost tuning at huge scale |
| Message store | Wide-column (Cassandra, Cosmos DB) | SQL | Wide-column fits append-heavy, partitioned-by-conversation data; SQL is fine for small scale |
| Ordering | Per-conversation server seq | Client timestamps / Lamport clocks | Server seq is simple and correct; needs a single sequencer per conversation |
| Group delivery | Push to all members | Pull for large groups | Push for small groups, pull for channels |
| Receipts | Per message per user rows | Read pointer per member | Pointers scale; per-message only for small groups if needed |
| Encryption | E2EE | TLS + at-rest encryption | E2EE for consumer privacy; server-readable for enterprise search and compliance |

## 9. How to Present This in an Interview

```text
0-5 min    Requirements: 1:1, groups, receipts, presence, offline push, media, ordering, no loss
5-10 min   Estimation: 2B msgs/day, ~23K/s avg, ~70K/s peak, 400 GB/day, 10M concurrent connections
10-15 min  APIs: WebSocket frames (send/ack/message/receipt), REST history with seq cursors, media upload
15-25 min  Diagram: LB -> gateways -> chat service -> store, registry, bus, push; walk the send flow
25-38 min  Deep dives: registry and routing, seq ordering + idempotency + sync, group fan-out, presence
38-43 min  Scaling: connection fleet or Azure SignalR Service, store partitioning, multi-region, reconnect storms
43-45 min  Trade-offs, E2EE note, what you would monitor (delivery latency, undelivered backlog)
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- Thin WebSocket gateways plus a connection registry let any service route a message to any user's device.
- Persist first, then ack the sender; deliver at-least-once and dedup with client message ids.
- A server-assigned per-conversation sequence gives consistent ordering and simple gap detection.
- Store messages once, partitioned by conversation and time; keep read receipts as pointers.
- Presence is ephemeral, TTL-based and in memory; fan it out only to interested viewers.
- Offline users get push notifications and sync by sequence when they reconnect.
- Media goes directly to blob storage via pre-signed URLs.
- In .NET, SignalR with Azure SignalR Service is the natural way to scale real-time connections.

**Cheat sheet**
```text
Scale       50M DAU, 2B msgs/day, ~23K/s avg, ~70K/s peak, ~4.8 deliveries/msg
Storage     ~400 GB/day text (~146 TB/yr), media ~20 TB/day in blob
Connections 10M concurrent, ~50-100K per server -> 100-200 gateways (or Azure SignalR Service)
Store       PK ((conversation_id, bucket), seq DESC) in Cassandra / Cosmos DB /conversationId
Ordering    server seq per conversation; client sorts by seq
Delivery    persist -> ack -> route via registry -> device ack -> receipt; dedup clientMsgId
Offline     pending + push via FCM/APNs; sync with afterSeq on reconnect
Presence    heartbeat 30 s, Redis TTL 60 s, debounce, subscribe on demand
Receipts    last_read_seq per member
Media       pre-signed upload -> blob -> CDN with signed URLs
```

**Checklist**
- [ ] Estimate messages per second, storage and concurrent connections
- [ ] Define WebSocket frames and REST endpoints
- [ ] Design the message table and partition key
- [ ] Draw gateways, registry, chat service, bus and push service
- [ ] Explain ordering with per-conversation sequence numbers
- [ ] Explain at-least-once delivery, dedup and gap sync
- [ ] Design presence and read receipts efficiently
- [ ] Handle offline delivery and media
- [ ] Discuss scaling connections and multi-region

**Interview questions (short answers)**

1. **Why WebSockets over HTTP polling?** A persistent bidirectional connection gives low latency and avoids constant polling overhead; polling is a fallback.
2. **How does the server know which machine a user is connected to?** A connection registry in Redis maps user and device to gateway id, refreshed by heartbeats.
3. **How do you guarantee ordering?** Assign a monotonic sequence per conversation on the server at persist time and sort by it on clients.
4. **How do you avoid losing messages?** Persist before acking, retry sends from the client with idempotency, and let devices sync from their last seen sequence.
5. **How do you avoid duplicates?** Client message id dedup on the server; recipients dedup by message id or seq.
6. **How do read receipts scale in groups?** Store a last-read sequence pointer per member and compute derived states on demand.
7. **How do you implement presence cheaply?** Heartbeats update a Redis key with TTL; notify only users actively viewing the contact, and debounce changes.
8. **What happens when the recipient is offline?** The message is stored, a push notification is sent, and the app syncs missed messages on reconnect.
9. **Why Cassandra or Cosmos DB for messages?** High write throughput, horizontal partitioning by conversation, and efficient range reads of the latest messages.
10. **How do you handle a 10,000-member channel?** Store once, push only to online members, and let others pull on open; avoid per-member writes.
11. **How does Azure SignalR Service help?** It holds client connections and handles cross-server fan-out to users and groups, so app servers stay stateless.
12. **What changes with end-to-end encryption?** The server stores ciphertext only, so search, moderation and previews move to clients, and key management per device becomes central.
