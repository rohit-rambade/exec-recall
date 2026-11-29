# Real-Time Chat with SignalR

A Slack-style chat server with rooms, direct messages, presence, typing indicators and read receipts, backed by SQL Server and able to scale out. It is a good advanced project because real-time systems force you to think about connection lifetimes, ordering, fan-out and what happens when you run more than one server.

| | |
| --- | --- |
| **Level** | Advanced |
| **Time** | 2–4 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core, SignalR, EF Core 10, SQL Server 2022, Redis (backplane), JavaScript or Blazor client |
| **You'll practise** | SignalR hubs and groups, JWT auth for WebSockets, keyset paging, presence tracking, file uploads, rate limiting, scale-out |

## 1. What You'll Build

- An ASP.NET Core app exposing a REST API (auth, rooms, history, uploads) and a SignalR hub at `/hubs/chat`.
- Users join **rooms** (public or private channels) and start **direct messages** (a DM is just a private room with exactly two members).
- Messages are saved to SQL Server first, then broadcast to the room's SignalR group.
- Clients load history with cursor-based paging when they scroll up.
- **Presence** (online/offline), **typing indicators** and **read receipts** update live.
- Images and files are uploaded over HTTP, stored on disk or Blob Storage, and referenced in messages.
- A minimal client: plain HTML + the `@microsoft/signalr` JavaScript package, or a Blazor WebAssembly app using `Microsoft.AspNetCore.SignalR.Client`.
- Two server instances behind a load balancer sharing a Redis backplane, to prove scale-out works.

```text
Chat.sln
├─ Chat.Api/
│  ├─ Hubs/ChatHub.cs, IChatClient.cs
│  ├─ Endpoints/AuthEndpoints.cs, RoomEndpoints.cs, MessageEndpoints.cs, UploadEndpoints.cs
│  ├─ Data/ChatDbContext.cs, Configurations/
│  ├─ Presence/IPresenceTracker.cs, InMemoryPresenceTracker.cs, RedisPresenceTracker.cs
│  ├─ Services/MessageService.cs, ProfanityFilter.cs
│  └─ wwwroot/ (index.html, chat.js) or a separate Chat.Client Blazor project
└─ Chat.Tests/
```

## 2. Features

**Must have**

- Register/login returning a JWT; the hub requires authentication.
- Create, list, join and leave rooms; private rooms require an invite.
- Direct messages between two users (find-or-create the DM room).
- Send, edit (own message, within 15 minutes) and soft-delete messages.
- Message history with cursor paging (`before=<messageId>&take=50`).
- Online presence that survives multiple tabs (a user is online while they have at least one connection).
- Typing indicators that expire automatically on the client.
- Read receipts per room ("last read message id" per member) and unread counts.
- Image/file sharing with size and type limits.
- Per-user message rate limit (for example 5 messages per 5 seconds).
- Redis backplane or Azure SignalR Service for scale-out.

**Nice to have**

- Reactions (emoji counts per message).
- Threads (reply to a message).
- Mentions with notifications (`@name`).
- Profanity filter / moderation queue, and admin ability to mute users.
- Message search with SQL Server full-text search.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Hubs, groups, strongly typed clients, file upload | Real-Time & Files |
| JWT issuing and validation | Authentication with JWT |
| Room membership checks | Authorization |
| Entities and relationships | Entity Framework Core with SQL Server, EF Core in Depth |
| Keyset paging | Filtering, Sorting & Pagination, Indexes |
| Unread counts | Aggregates, GROUP BY & HAVING, Joins |
| Message rate limiting | Rate Limiting |
| Thread-safe presence tracking | Collection Interfaces, Custom Collections & Variance, Multithreading: Threads |
| Async patterns | Tasks & the Task Parallel Library (TPL) |
| Profanity filter | Strings & StringBuilder, DateTime, Math & Regular Expressions |
| Scale-out and hosting | Deployment, Health Checks & Observability |

## 4. Data Model

```mermaid
erDiagram
    USER ||--o{ ROOM_MEMBER : joins
    ROOM ||--o{ ROOM_MEMBER : has
    ROOM ||--o{ MESSAGE : contains
    USER ||--o{ MESSAGE : sends
    MESSAGE ||--o{ ATTACHMENT : has
    MESSAGE ||--o{ REACTION : receives
    USER ||--o{ REACTION : gives
```

```csharp
namespace Chat.Api.Data;

public enum RoomKind { Public, Private, Direct }

public sealed class User
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public required string UserName { get; set; }
    public required string DisplayName { get; set; }
    public required string PasswordHash { get; set; }
    public DateTimeOffset? LastSeenAt { get; set; }
}

public sealed class Room
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public required string Name { get; set; }          // for DMs: derived, e.g. "dm:{userA}:{userB}" with ids sorted
    public RoomKind Kind { get; init; }
    public Guid CreatedById { get; init; }
    public List<RoomMember> Members { get; } = [];
}

public sealed class RoomMember
{
    public Guid RoomId { get; init; }
    public Guid UserId { get; init; }
    public long? LastReadMessageId { get; set; }      // read receipt
    public DateTimeOffset JoinedAt { get; init; }
    public bool IsMuted { get; set; }
}

public sealed class Message
{
    public long Id { get; init; }                     // IDENTITY: gives a total order per database
    public Guid RoomId { get; init; }
    public Guid SenderId { get; init; }
    public required string Body { get; set; }
    public DateTimeOffset SentAt { get; init; }
    public DateTimeOffset? EditedAt { get; set; }
    public bool IsDeleted { get; set; }
    public List<Attachment> Attachments { get; } = [];
}

public sealed record Attachment(Guid Id, long MessageId, string FileName, string ContentType, long SizeBytes, string StoragePath);
```

Index for history paging: `(RoomId, Id DESC)` including `SenderId, Body, SentAt`. A unique index on `Room.Name` where `Kind = Direct` stops two DM rooms being created for the same pair.

## 5. API Endpoints and Hub Methods

| Kind | Route / Method | Notes |
| --- | --- | --- |
| `POST` | `/api/auth/register`, `/api/auth/login` | Returns JWT |
| `GET` | `/api/rooms` | Rooms the user belongs to, with unread counts |
| `POST` | `/api/rooms` | Create public/private room |
| `POST` | `/api/rooms/{id}/join` / `leave` | Public rooms; private need invite |
| `POST` | `/api/rooms/{id}/invites` | `{ userId }` |
| `POST` | `/api/dms/{userId}` | Find-or-create DM room |
| `GET` | `/api/rooms/{id}/messages?before=&take=50` | Cursor paging, newest first |
| `POST` | `/api/uploads` | Multipart; returns attachment id |
| `GET` | `/api/files/{id}` | Authorised download (member of the room only) |
| Hub → server | `JoinRoom(roomId)`, `LeaveRoom(roomId)` | Adds/removes connection from group |
| Hub → server | `SendMessage(roomId, body, attachmentIds)` | Persists, then broadcasts |
| Hub → server | `EditMessage(id, body)`, `DeleteMessage(id)` | |
| Hub → server | `Typing(roomId)` | Throttled on client (once per 3 s) |
| Hub → server | `MarkRead(roomId, messageId)` | Updates `LastReadMessageId` |
| Server → client | `MessageReceived`, `MessageEdited`, `MessageDeleted` | |
| Server → client | `UserTyping`, `ReadReceipt`, `PresenceChanged` | |

## 6. Step-by-Step Build Plan

### Milestone 1: Auth and data

Set up EF Core, the entities and migration, and JWT login (`PasswordHasher<User>` from Identity is enough for hashing). Seed three users and a `#general` room.

**Done when** you can log in with a `.http` file and call `GET /api/rooms` with the token.

### Milestone 2: The hub with JWT

Browsers cannot set an `Authorization` header on a WebSocket, so the SignalR client sends the token as an `access_token` query string parameter. Tell the JWT handler to read it for hub paths only:

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.TokenValidationParameters = /* issuer, audience, key, lifetime */;
        o.Events = new JwtBearerEvents
        {
            OnMessageReceived = ctx =>
            {
                var token = ctx.Request.Query["access_token"];
                if (!string.IsNullOrEmpty(token) && ctx.HttpContext.Request.Path.StartsWithSegments("/hubs"))
                    ctx.Token = token;
                return Task.CompletedTask;
            }
        };
    });

builder.Services.AddSignalR();
app.MapHub<ChatHub>("/hubs/chat").RequireAuthorization();
```

Because the token appears in the URL, keep tokens short-lived and make sure request logging does not record query strings for `/hubs`.

A strongly typed hub keeps client method names in one place:

```csharp
public interface IChatClient
{
    Task MessageReceived(MessageDto message);
    Task UserTyping(Guid roomId, Guid userId, string displayName);
    Task ReadReceipt(Guid roomId, Guid userId, long messageId);
    Task PresenceChanged(Guid userId, bool isOnline);
}

[Authorize]
public sealed class ChatHub(MessageService messages, IRoomAccess access, IPresenceTracker presence) : Hub<IChatClient>
{
    private Guid UserId => Guid.Parse(Context.UserIdentifier!);   // from the "sub"/NameIdentifier claim

    public async Task JoinRoom(Guid roomId)
    {
        if (!await access.IsMemberAsync(roomId, UserId)) throw new HubException("Not a member of this room.");
        await Groups.AddToGroupAsync(Context.ConnectionId, RoomGroup(roomId));
    }

    public async Task SendMessage(Guid roomId, string body, Guid[]? attachmentIds)
    {
        if (!await access.IsMemberAsync(roomId, UserId)) throw new HubException("Not a member of this room.");
        var dto = await messages.SaveAsync(roomId, UserId, body, attachmentIds ?? [], Context.ConnectionAborted);
        await Clients.Group(RoomGroup(roomId)).MessageReceived(dto);
    }

    public Task Typing(Guid roomId) =>
        Clients.OthersInGroup(RoomGroup(roomId)).UserTyping(roomId, UserId, Context.User!.Identity!.Name!);

    internal static string RoomGroup(Guid roomId) => $"room:{roomId}";
}
```

Hubs are transient: never store state in hub fields. Group membership is per connection and is lost on reconnect, so the client must call `JoinRoom` again in its `onreconnected` handler.

**Done when** two browsers logged in as different users exchange messages in `#general`.

### Milestone 3: History with cursor paging

Offset paging (`Skip/Take`) breaks when new messages arrive while you scroll. Use the message id as a cursor:

```csharp
public async Task<IReadOnlyList<MessageDto>> GetPageAsync(Guid roomId, long? before, int take, CancellationToken ct) =>
    await db.Messages
        .Where(m => m.RoomId == roomId && (before == null || m.Id < before))
        .OrderByDescending(m => m.Id)
        .Take(Math.Clamp(take, 1, 100))
        .Select(m => new MessageDto(m.Id, m.RoomId, m.SenderId, m.IsDeleted ? "" : m.Body, m.SentAt, m.EditedAt, m.IsDeleted))
        .ToListAsync(ct);
```

**Done when** scrolling up loads older messages with no duplicates or gaps while others keep posting.

### Milestone 4: Presence

A user may have several connections (tabs, phone). Track connection counts, not booleans, and only broadcast on the 0→1 and 1→0 changes.

```csharp
public sealed class InMemoryPresenceTracker : IPresenceTracker
{
    private readonly Dictionary<Guid, int> _counts = [];
    private readonly Lock _gate = new();   // System.Threading.Lock, .NET 9+

    public bool Connected(Guid userId)     // returns true if the user just came online
    {
        lock (_gate)
        {
            _counts[userId] = _counts.GetValueOrDefault(userId) + 1;
            return _counts[userId] == 1;
        }
    }

    public bool Disconnected(Guid userId)  // returns true if the user just went offline
    {
        lock (_gate)
        {
            if (!_counts.TryGetValue(userId, out var n)) return false;
            if (n <= 1) { _counts.Remove(userId); return true; }
            _counts[userId] = n - 1;
            return false;
        }
    }
}
```

Call these from `OnConnectedAsync` / `OnDisconnectedAsync`. This only works on one server; once you scale out, move counts to Redis (`INCR`/`DECR` on `presence:{userId}` plus a set of connection ids with expiry, so a crashed server does not leave users "online" forever).

**Done when** closing one of two tabs keeps the user online and closing both marks them offline for others.

### Milestone 5: Typing indicators and read receipts

Typing is fire-and-forget and never stored. The client throttles sends and hides the indicator after about 4 seconds without a new event. Read receipts update `RoomMember.LastReadMessageId` (only ever forwards: `if (messageId > current)`), then broadcast. Unread count for each room is a single query:

```sql
SELECT rm.RoomId, COUNT(m.Id) AS Unread
FROM   dbo.RoomMembers rm
LEFT JOIN dbo.Messages m
       ON m.RoomId = rm.RoomId AND m.Id > ISNULL(rm.LastReadMessageId, 0) AND m.SenderId <> rm.UserId
WHERE  rm.UserId = @UserId
GROUP BY rm.RoomId;
```

**Done when** the room list shows correct unread badges after a reload, and another member sees "seen by" update live.

### Milestone 6: Files and images

Upload over HTTP, not through the hub (hub messages have a default 32 KB maximum size). Validate size and content type, generate the storage name yourself (never trust the client's file name for paths), and check the first bytes for image signatures if you accept images. Downloads go through an endpoint that checks room membership. Send the returned attachment ids with `SendMessage`.

**Done when** an image shows inline in the client and a non-member gets `403` on its URL.

### Milestone 7: Rate limiting and moderation

The ASP.NET Core rate limiter applies to HTTP requests, and a WebSocket connection is one long request, so it does not limit individual hub calls. Implement a per-user limiter inside the hub path, for example with `System.Threading.RateLimiting`:

```csharp
public sealed class MessageRateLimiter
{
    private readonly PartitionedRateLimiter<Guid> _limiter = PartitionedRateLimiter.Create<Guid, Guid>(userId =>
        RateLimitPartition.GetSlidingWindowLimiter(userId, _ => new SlidingWindowRateLimiterOptions
        {
            PermitLimit = 5, Window = TimeSpan.FromSeconds(5), SegmentsPerWindow = 5, QueueLimit = 0
        }));

    public bool TryAcquire(Guid userId) => _limiter.AttemptAcquire(userId).IsAcquired;
}
```

You can call it from `SendMessage` or from an `IHubFilter` that wraps every hub invocation. For moderation, start with a word list and a regex with word boundaries, mask matches, and log (by message id) for review.

**Done when** a script sending 20 messages in a second gets a `HubException` after the fifth.

### Milestone 8: Scale out

Run two instances on different ports behind a simple load balancer (YARP or nginx). Without a backplane, users on instance A do not see messages sent on instance B. Add the Redis backplane:

```csharp
builder.Services.AddSignalR()
    .AddStackExchangeRedis(builder.Configuration.GetConnectionString("Redis")!,
        o => o.Configuration.ChannelPrefix = RedisChannel.Literal("chat"));
```

Negotiate plus WebSockets needs sticky sessions unless clients use `skipNegotiation: true` with the WebSockets transport only. On Azure, **Azure SignalR Service** (`AddAzureSignalR()`) removes both the backplane and the sticky-session concern because clients connect to the service.

**Done when** users connected to different instances chat normally.

## 7. Stretch Goals

- Message delivery guarantees: give each message a client-generated id, de-duplicate on save, and let the client re-send unacknowledged messages after reconnect.
- Fetch missed messages after reconnect using the last seen message id.
- MessagePack protocol (`AddMessagePackProtocol()`) and a size comparison against JSON.
- Push notifications for offline users (web push).
- Full-text message search, and end-to-end encryption for DMs as a research write-up.
- Load test with many concurrent connections and record memory per connection.

## 8. Testing & Deployment

- **Unit tests:** presence tracker (concurrent connect/disconnect from many tasks), profanity filter, rate limiter.
- **Hub integration tests:** start the app with `WebApplicationFactory`, build a `HubConnection` that uses the test server's handler (`o.HttpMessageHandlerFactory = _ => server.CreateHandler()` with the long-polling transport, since the test server does not do real WebSockets), and assert that user B receives what user A sends.
- **Authorization tests:** non-members cannot join a private room, fetch its history or download its files.
- **Deployment:** Docker Compose with `api` (two replicas), `sqlserver`, `redis` and a reverse proxy. On Azure, App Service with WebSockets enabled and ARR affinity on, or Container Apps plus Azure SignalR Service.

## 9. Show It Off

- A GIF with three windows: messages, typing indicator, read receipt and presence changing live.
- README diagram of the scale-out setup and an explanation of what the backplane does.
- A short section "What happens on reconnect" describing how groups and missed messages are handled.

Interview talking points:

1. Why messages are persisted before broadcast, and what the client sees if the save fails.
2. How JWT auth works for WebSockets (`access_token` query string) and the logging risk it creates.
3. Presence with connection counts, and why it needs an external store and expiry once you scale out.
4. Cursor versus offset paging for a feed that keeps growing.
5. Redis backplane versus Azure SignalR Service: cost, latency and operational trade-offs.

## 10. Checklist

- [ ] EF Core model with rooms, members, messages and attachments
- [ ] JWT login and authenticated hub using `access_token` for `/hubs`
- [ ] Join/leave rooms with membership checks
- [ ] Send, edit and delete messages, saved before broadcast
- [ ] Direct messages with unique DM room per pair
- [ ] Cursor-paged message history
- [ ] Presence tracking with multi-connection support
- [ ] Typing indicators and read receipts with unread counts
- [ ] File and image upload with authorised download
- [ ] Per-user message rate limiting in the hub
- [ ] Minimal JavaScript or Blazor client with reconnect handling
- [ ] Redis backplane tested with two instances
- [ ] Hub integration tests and README with demo GIF
