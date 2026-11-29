# Real-Time & Files

Two features most real APIs eventually need: uploading and downloading files (claim documents such as `bill.pdf`) safely, and pushing updates to clients in real time ("claim 1002 approved") with SignalR or Server-Sent Events. The page ends with a comparison of SignalR, SSE and polling.

## 1. The Claim Documents Feature

Hospitals attach documents to a claim: bills, discharge summaries, prescriptions. A new entity stores the metadata; the file bytes live in storage, not in the `Claims` table.

```csharp
namespace ClaimsApi.Models;

public class ClaimDocument
{
    public int ClaimDocumentId { get; set; }
    public int ClaimId { get; set; }
    public Claim? Claim { get; set; }
    public required string OriginalFileName { get; set; }   // for display only
    public required string StoredFileName { get; set; }     // generated, e.g. a GUID
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public DateTimeOffset UploadedAt { get; set; }
}

public record ClaimDocumentDto(int ClaimDocumentId, string FileName, string ContentType, long SizeBytes, DateTimeOffset UploadedAt);
```

Routes: `POST /api/claims/{id:int}/documents`, `GET /api/claims/{id:int}/documents`, `GET /api/claims/{id:int}/documents/{docId:int}`.

## 2. Uploading with IFormFile

Clients send `multipart/form-data`. ASP.NET Core binds each file part to an `IFormFile`.

```csharp
[ApiController]
[Route("api/claims/{claimId:int}/documents")]
public class ClaimDocumentsController(
    IClaimDocumentService documents, ClaimsDbContext db, IWebHostEnvironment env) : ControllerBase
{
    private string _folder => Path.Combine(env.ContentRootPath, "App_Data", "claim-docs");

    [HttpPost]
    [RequestSizeLimit(10 * 1024 * 1024)]                                   // 10 MB for this action
    [RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024)]
    [Consumes("multipart/form-data")]
    public async Task<ActionResult<ClaimDocumentDto>> Upload(
        int claimId, IFormFile file, CancellationToken ct)
    {
        var result = await documents.SaveAsync(claimId, file, ct);
        return CreatedAtAction(nameof(Download), new { claimId, docId = result.ClaimDocumentId }, result);
    }
}
```

```http
POST /api/claims/1002/documents
Content-Type: multipart/form-data; boundary=----X

------X
Content-Disposition: form-data; name="file"; filename="bill.pdf"
Content-Type: application/pdf

%PDF-1.7 ...binary...
------X--

HTTP/1.1 201 Created
Location: /api/claims/1002/documents/15

{"claimDocumentId":15,"fileName":"bill.pdf","contentType":"application/pdf","sizeBytes":284311,"uploadedAt":"2025-09-03T10:15:00+00:00"}
```

```bash
curl -X POST https://localhost:5001/api/claims/1002/documents \
  -H "Authorization: Bearer <token>" -F "file=@bill.pdf;type=application/pdf"
```

**Useful `IFormFile` members:** `FileName` (client supplied, untrusted), `ContentType` (client supplied, untrusted), `Length`, `OpenReadStream()`, `CopyToAsync(stream)`. Multiple files: `IFormFileCollection files` or `List<IFormFile>`. Extra fields: add `[FromForm] string description`, or bind a whole form DTO with `[FromForm]`.

**Minimal API version**

```csharp
app.MapPost("/api/claims/{claimId:int}/documents",
    async (int claimId, IFormFile file, IClaimDocumentService documents, CancellationToken ct) =>
    {
        var result = await documents.SaveAsync(claimId, file, ct);
        return TypedResults.Created($"/api/claims/{claimId}/documents/{result.ClaimDocumentId}", result);
    })
    .RequireAuthorization()
    .DisableAntiforgery();   // see note
```

Since .NET 8, minimal API endpoints that bind `IFormFile`/form data require **antiforgery validation** by default. For a token-authenticated API called by non-browser clients, call `.DisableAntiforgery()`; for cookie-authenticated browser apps, keep antiforgery and send the token.

## 3. Size Limits

Several limits apply; the smallest one wins.

| Limit | Default | Where to change |
| --- | --- | --- |
| Kestrel `MaxRequestBodySize` | 30,000,000 bytes (about 28.6 MB) | `ConfigureKestrel(o => o.Limits.MaxRequestBodySize = ...)` globally, `[RequestSizeLimit]` / `[DisableRequestSizeLimit]` per action |
| `FormOptions.MultipartBodyLengthLimit` | 128 MB | `builder.Services.Configure<FormOptions>(...)` or `[RequestFormLimits]` |
| IIS `maxAllowedContentLength` | About 28.6 MB (30,000,000 bytes) | `web.config` `requestLimits` (when hosted in IIS) |
| Reverse proxy | Nginx `client_max_body_size` defaults to 1 MB | Proxy configuration |

```csharp
using Microsoft.AspNetCore.Http.Features;

builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 20 * 1024 * 1024);   // 20 MB global

builder.Services.Configure<FormOptions>(o =>
{
    o.MultipartBodyLengthLimit = 20 * 1024 * 1024;
    o.ValueLengthLimit = 4 * 1024;        // max length of a non-file form value
    o.MultipartHeadersLengthLimit = 16 * 1024;
});
```

For minimal APIs, per-endpoint limits can be set through endpoint metadata in recent versions (for example `.WithMetadata(new RequestSizeLimitAttribute(10_000_000))`), or by setting `IHttpMaxRequestBodySizeFeature.MaxRequestBodySize` before the body is read. Keep a sensible global limit and raise it only on upload endpoints.

Exceeding the Kestrel limit gives `413 Payload Too Large` (or a `BadHttpRequestException` you should map to 413). Remember the "Nginx returns 413 at 1 MB" surprise when deploying behind a proxy.

## 4. Validating Uploaded Files

Never trust anything the client sends about a file. Validate:

1. **Size:** reject empty files and files above your limit (`file.Length`).
2. **Extension:** allow-list (`.pdf`, `.jpg`, `.jpeg`, `.png`), never a deny-list.
3. **Content:** check the file signature ("magic bytes"), because `ContentType` and the extension are just client-supplied strings.
4. **Name:** never use the client file name as a path. Generate your own.
5. **Business rules:** the claim exists, the caller may access it, a per-claim document limit.
6. **Malware:** scan files from external users with an antivirus service before making them available to staff.

```csharp
namespace ClaimsApi.Validators;

public static class FileValidator
{
    public const long MaxBytes = 10 * 1024 * 1024;

    private static readonly Dictionary<string, byte[][]> Signatures = new(StringComparer.OrdinalIgnoreCase)
    {
        [".pdf"]  = [[0x25, 0x50, 0x44, 0x46]],                 // %PDF
        [".png"]  = [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]],
        [".jpg"]  = [[0xFF, 0xD8, 0xFF]],
        [".jpeg"] = [[0xFF, 0xD8, 0xFF]],
    };

    public static async Task<string?> ValidateAsync(IFormFile file, CancellationToken ct)
    {
        if (file.Length == 0) return "File is empty.";
        if (file.Length > MaxBytes) return $"File exceeds {MaxBytes / 1024 / 1024} MB.";

        var ext = Path.GetExtension(file.FileName);
        if (string.IsNullOrEmpty(ext) || !Signatures.TryGetValue(ext, out var sigs))
            return "Only PDF, PNG and JPEG files are allowed.";

        var header = new byte[8];
        await using var stream = file.OpenReadStream();
        int read = await stream.ReadAtLeastAsync(header, header.Length, throwOnEndOfStream: false, ct);

        bool matches = sigs.Any(sig => read >= sig.Length && header.AsSpan(0, sig.Length).SequenceEqual(sig));
        return matches ? null : "File content does not match its extension.";
    }
}
```

Return validation failures as a 400 ProblemDetails, the same as other validation errors.

## 5. Storing Files

| | Local disk / file share | Database (`VARBINARY(MAX)`) | Blob storage (Azure Blob, S3) |
| --- | --- | --- | --- |
| Setup | Easiest | Easy | Needs an account/SDK |
| Scales across instances | No (unless a shared network drive) | Yes | Yes |
| Cost / DB size | Cheap | Bloats backups and the buffer pool | Cheap, tiered |
| Serving large files | Fine | Poor | Excellent; can hand out time-limited URLs |
| Good for | Single-server, dev | Small files that must be transactional with data | Production default for cloud APIs |

**Never trust the file name.** A file name like `..\..\appsettings.json` or `web.config` could overwrite files (path traversal), and names can contain characters invalid on your OS. Store under a generated name; keep the original only as display metadata (HTML-encode it when shown).

```csharp
public class ClaimDocumentService(ClaimsDbContext db, IWebHostEnvironment env, TimeProvider time)
    : IClaimDocumentService
{
    public async Task<ClaimDocumentDto> SaveAsync(int claimId, IFormFile file, CancellationToken ct)
    {
        if (!await db.Claims.AnyAsync(c => c.ClaimId == claimId, ct))
            throw new NotFoundException($"Claim {claimId} not found.");

        if (await FileValidator.ValidateAsync(file, ct) is { } error)
            throw new ValidationException(error);

        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        var storedName = $"{Guid.NewGuid():N}{ext}";

        // Outside wwwroot so files are never served directly as static files
        var folder = Path.Combine(env.ContentRootPath, "App_Data", "claim-docs");
        Directory.CreateDirectory(folder);

        await using (var target = File.Create(Path.Combine(folder, storedName)))
            await file.CopyToAsync(target, ct);

        var doc = new ClaimDocument
        {
            ClaimId = claimId,
            OriginalFileName = Path.GetFileName(file.FileName),
            StoredFileName = storedName,
            ContentType = ext == ".pdf" ? "application/pdf" : ext == ".png" ? "image/png" : "image/jpeg",
            SizeBytes = file.Length,
            UploadedAt = time.GetUtcNow()
        };
        db.Add(doc);
        await db.SaveChangesAsync(ct);

        return new(doc.ClaimDocumentId, doc.OriginalFileName, doc.ContentType, doc.SizeBytes, doc.UploadedAt);
    }
}
```

Note the content type is derived from the validated extension, not taken from the client.

**Azure Blob Storage version**

```csharp
// dotnet add package Azure.Storage.Blobs
var container = new BlobContainerClient(new Uri(config["Storage:ClaimDocsUrl"]!), new DefaultAzureCredential());
var blob = container.GetBlobClient($"claims/{claimId}/{storedName}");

await using var stream = file.OpenReadStream();
await blob.UploadAsync(stream, new BlobUploadOptions
{
    HttpHeaders = new BlobHttpHeaders { ContentType = contentType }
}, ct);
```

With blob storage you can also let clients download directly using a short-lived SAS URL, so large files never pass through the API.

## 6. Streaming Large Uploads

`IFormFile` buffers: files over 64 KB are written to a temporary file on disk before your action runs, and the whole request is read first. For very large files (scanned case files of hundreds of MB), stream the request instead with `MultipartReader`, so data flows straight to storage with constant memory.

```csharp
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Net.Http.Headers;

[HttpPost("stream")]
[DisableRequestSizeLimit]
[RequestFormLimits(MultipartBodyLengthLimit = long.MaxValue)]
public async Task<IActionResult> UploadLarge(int claimId, CancellationToken ct)
{
    var boundary = HeaderUtilities.RemoveQuotes(
        MediaTypeHeaderValue.Parse(Request.ContentType).Boundary).Value;
    if (string.IsNullOrEmpty(boundary)) return BadRequest("Missing multipart boundary.");

    var reader = new MultipartReader(boundary, Request.Body);
    while (await reader.ReadNextSectionAsync(ct) is { } section)
    {
        if (!ContentDispositionHeaderValue.TryParse(section.ContentDisposition, out var cd) || !cd.IsFileDisposition())
            continue;

        var storedName = $"{Guid.NewGuid():N}.pdf";
        await using var target = System.IO.File.Create(Path.Combine(_folder, storedName));
        await section.Body.CopyToAsync(target, ct);     // streams chunk by chunk
        // validate signature from the saved file, record metadata, enforce your own max size
    }
    return Ok();
}
```

To stop MVC from reading the form before your action, also remove form value providers (the docs show a `[DisableFormValueModelBinding]` resource filter) and do not declare `IFormFile` parameters. With streaming you must enforce size and type limits yourself.

## 7. Downloading Files

**Controllers**

```csharp
[HttpGet("{docId:int}")]
public async Task<IActionResult> Download(int claimId, int docId, CancellationToken ct)
{
    var doc = await db.ClaimDocuments.AsNoTracking()
        .FirstOrDefaultAsync(d => d.ClaimId == claimId && d.ClaimDocumentId == docId, ct);
    if (doc is null) return NotFound();

    var path = Path.Combine(env.ContentRootPath, "App_Data", "claim-docs", doc.StoredFileName);

    // PhysicalFile streams from disk efficiently; enableRangeProcessing supports resumable downloads
    return PhysicalFile(path, doc.ContentType, doc.OriginalFileName, enableRangeProcessing: true);
}
```

| Helper | Source |
| --- | --- |
| `File(byte[] bytes, contentType, downloadName)` | In-memory bytes (small files only) |
| `File(Stream stream, contentType, downloadName, enableRangeProcessing)` | Any stream (blob, database stream); the framework disposes it |
| `PhysicalFile(path, contentType, downloadName)` | Absolute path on disk |
| `TypedResults.File(...)`, `TypedResults.PhysicalFile(...)`, `TypedResults.Stream(...)` | Minimal API equivalents |

**Minimal API**

```csharp
app.MapGet("/api/claims/{claimId:int}/documents/{docId:int}",
    async Task<Results<FileStreamHttpResult, NotFound>> (int claimId, int docId, IClaimDocumentService docs, CancellationToken ct) =>
    {
        var file = await docs.OpenAsync(claimId, docId, ct);   // returns (Stream, ContentType, FileName)?
        return file is null
            ? TypedResults.NotFound()
            : TypedResults.File(file.Value.Stream, file.Value.ContentType, file.Value.FileName, enableRangeProcessing: true);
    })
    .RequireAuthorization();
```

Passing a `fileDownloadName` sets `Content-Disposition: attachment; filename="bill.pdf"` (the browser saves it). Omit it to display inline (for example a PDF preview). The framework encodes non-ASCII names using `filename*`.

**Authorisation:** check that the caller may see that claim's documents (same rule as the claim itself, e.g. officers only for their hospital). Do not serve documents from `wwwroot`, where static file middleware would bypass authorisation.

### Range requests

With `enableRangeProcessing: true`, clients can request parts of a file to resume downloads or seek in media:

```http
GET /api/claims/1002/documents/15
Range: bytes=0-1023

HTTP/1.1 206 Partial Content
Accept-Ranges: bytes
Content-Range: bytes 0-1023/284311
Content-Length: 1024
Content-Type: application/pdf
```

ETag and `Last-Modified` can also be passed to `File(...)` so clients get `304 Not Modified` on repeat downloads.

## 8. SignalR Basics

**SignalR** is ASP.NET Core's real-time library. The server calls methods on connected clients, and clients call methods on the server. It negotiates the best transport: **WebSockets**, then Server-Sent Events, then long polling, and handles connection management, reconnection and groups. SignalR is included in ASP.NET Core (server side); clients exist for JavaScript/TypeScript, .NET, Java and others.

**Use case:** when a claim is approved or rejected, notify officers and the hospital's dashboard immediately.

### A strongly typed hub

```csharp
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace ClaimsApi.Hubs;

public record ClaimStatusChanged(int ClaimId, string Status, decimal? ApprovedAmount, DateTimeOffset At);

public interface IClaimsClient
{
    Task ClaimStatusChanged(ClaimStatusChanged change);
    Task ClaimCreated(ClaimDto claim);
}

[Authorize]
public class ClaimsHub : Hub<IClaimsClient>
{
    public override async Task OnConnectedAsync()
    {
        // Put the connection in its hospital's group, based on a claim in the JWT
        var hospitalId = Context.User?.FindFirst("hospital_id")?.Value;
        if (hospitalId is not null)
            await Groups.AddToGroupAsync(Context.ConnectionId, $"hospital-{hospitalId}");

        if (Context.User?.IsInRole("Admin") == true)
            await Groups.AddToGroupAsync(Context.ConnectionId, "admins");

        await base.OnConnectedAsync();
    }

    // Client -> server: subscribe to one claim's updates
    public Task WatchClaim(int claimId) =>
        Groups.AddToGroupAsync(Context.ConnectionId, $"claim-{claimId}");
}
```

A strongly typed hub (`Hub<IClaimsClient>`) gives compile-time checking instead of `Clients.All.SendAsync("ClaimStatusChanged", ...)` with magic strings.

```csharp
// Program.cs
builder.Services.AddSignalR();

app.MapHub<ClaimsHub>("/hubs/claims");
```

Hubs are **transient**: a new instance per call. Do not store state in hub fields; use groups, a database or a cache.

### Sending from a service with IHubContext

Approvals happen in `ClaimService`, not in the hub. Inject `IHubContext` to push from anywhere (services, background workers, controllers).

```csharp
public class ClaimService(
    ClaimsDbContext db,
    IHubContext<ClaimsHub, IClaimsClient> hub,
    TimeProvider time) : IClaimService
{
    public async Task<ClaimDto?> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct)
    {
        var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
        if (claim is null) return null;

        // rules: Pending only, 0 < ApprovedAmount <= Amount
        claim.ApprovedAmount = req.ApprovedAmount;
        claim.Status = ClaimStatus.Approved;
        await db.SaveChangesAsync(ct);

        var change = new ClaimStatusChanged(id, "Approved", req.ApprovedAmount, time.GetUtcNow());
        await hub.Clients.Groups($"hospital-{claim.HospitalId}", $"claim-{id}", "admins").ClaimStatusChanged(change);

        return await GetByIdAsync(id, ct);
    }
}
```

| Target | Who receives |
| --- | --- |
| `Clients.All` | Every connection |
| `Clients.Group("hospital-1")` / `Groups(...)` | Connections in the group(s) |
| `Clients.User(userId)` | All connections of one user (from `ClaimTypes.NameIdentifier` by default) |
| `Clients.Client(connectionId)` | One connection |
| `Clients.Caller`, `Clients.Others` (inside a hub) | The calling connection / everyone else |

Send notifications **after** `SaveChangesAsync` succeeds, so clients never hear about a change that rolled back. For guaranteed delivery, write an outbox row in the same transaction and push from a background service.

### Authentication with JWT

Browsers cannot set an `Authorization` header on WebSocket connections, so the JS client sends the token as an `access_token` query string. Tell the JWT handler to read it for hub paths:

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        // ... normal validation parameters (see the JWT page)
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
```

Make sure query strings are not logged by your proxy, since they now contain tokens. Group membership is fixed at connect time, so a user whose hospital changes must reconnect.

### JavaScript client

```javascript
// npm install @microsoft/signalr
import * as signalR from "@microsoft/signalr";

const connection = new signalR.HubConnectionBuilder()
  .withUrl("https://localhost:5001/hubs/claims", {
    accessTokenFactory: () => getAccessToken()   // called on connect and reconnect
  })
  .withAutomaticReconnect()
  .configureLogging(signalR.LogLevel.Warning)
  .build();

connection.on("ClaimStatusChanged", change => {
  console.log(`Claim ${change.claimId} is now ${change.status}`);
  refreshClaimRow(change.claimId);
});

connection.onreconnected(() => connection.invoke("WatchClaim", 1002));

await connection.start();
await connection.invoke("WatchClaim", 1002);
```

CORS: browser clients on another origin need a CORS policy with `AllowCredentials()` and explicit origins (see the CORS page).

### Scaling out

Each server knows only its own connections. With two instances behind a load balancer, a message sent on server A will not reach clients connected to server B.

| Option | How |
| --- | --- |
| **Azure SignalR Service** | Managed service holds all connections; your servers just send. `builder.Services.AddSignalR().AddAzureSignalR();` (package `Microsoft.Azure.SignalR`). Simplest at scale |
| **Redis backplane** | Servers publish messages through Redis pub/sub. `AddSignalR().AddStackExchangeRedis(connStr)` (package `Microsoft.AspNetCore.SignalR.StackExchangeRedis`) |
| **Sticky sessions** | Required for self-hosted scale-out unless clients use WebSockets only with `skipNegotiation` |

Also consider connection limits (each WebSocket holds a connection) and that `IHubContext` messages are fire-and-forget: a disconnected client misses them, so the UI should reload state on reconnect.

## 9. Server-Sent Events (SSE)

**SSE** is a simple standard for one-way server-to-client streaming over plain HTTP: the response has `Content-Type: text/event-stream` and stays open, and the server writes `event:`/`data:` lines. Browsers have a built-in `EventSource` client with automatic reconnection. No WebSockets, no extra library.

.NET 10 adds a built-in result, `TypedResults.ServerSentEvents`, which writes an `IAsyncEnumerable<T>` as SSE (using `System.Net.ServerSentEvents`). Check the exact overloads in the current docs.

```csharp
using System.Runtime.CompilerServices;
using System.Threading.Channels;

// A simple in-process broadcaster (singleton). Approvals call Publish().
public class ClaimEventBroadcaster
{
    private readonly List<Channel<ClaimStatusChanged>> _subscribers = [];
    private readonly Lock _lock = new();

    public void Publish(ClaimStatusChanged change)
    {
        lock (_lock) foreach (var ch in _subscribers) ch.Writer.TryWrite(change);
    }

    public async IAsyncEnumerable<ClaimStatusChanged> Subscribe([EnumeratorCancellation] CancellationToken ct)
    {
        var channel = Channel.CreateBounded<ClaimStatusChanged>(100);
        lock (_lock) _subscribers.Add(channel);
        try
        {
            await foreach (var item in channel.Reader.ReadAllAsync(ct))
                yield return item;
        }
        finally
        {
            lock (_lock) _subscribers.Remove(channel);
        }
    }
}

builder.Services.AddSingleton<ClaimEventBroadcaster>();

// .NET 10
app.MapGet("/api/claims/events", (ClaimEventBroadcaster broadcaster, CancellationToken ct) =>
        TypedResults.ServerSentEvents(broadcaster.Subscribe(ct), eventType: "claimStatusChanged"))
   .RequireAuthorization();
```

```http
GET /api/claims/events
Accept: text/event-stream

HTTP/1.1 200 OK
Content-Type: text/event-stream

event: claimStatusChanged
data: {"claimId":1002,"status":"Approved","approvedAmount":100000,"at":"2025-09-03T10:20:00+00:00"}

```

```javascript
const source = new EventSource("/api/claims/events", { withCredentials: true });
source.addEventListener("claimStatusChanged", e => {
  const change = JSON.parse(e.data);
  refreshClaimRow(change.claimId);
});
```

Before .NET 10, you write SSE manually: set `Content-Type: text/event-stream`, write `data: ...\n\n` and flush after each event. Limitations: one-way only, text only, the browser `EventSource` cannot set an `Authorization` header (use cookies or a fetch-based client), and HTTP/1.1 browsers limit open connections per domain (HTTP/2 removes this). With multiple instances you still need a backplane (Redis pub/sub) for the broadcaster.

## 10. SignalR vs SSE vs Polling

| | SignalR | Server-Sent Events | Polling (`GET` every N seconds) |
| --- | --- | --- | --- |
| Direction | Two-way | Server to client | Client pulls |
| Transport | WebSockets, falls back to SSE/long polling | HTTP streaming | Normal HTTP requests |
| Client | SignalR library | Built-in `EventSource` | Any HTTP client |
| Latency | Very low | Very low | Up to the interval |
| Server cost | Persistent connections; backplane for scale-out | Persistent connections; your own fan-out | Many short requests, mostly "no change"; cacheable |
| Groups, users, reconnection | Built in | Reconnect built in; groups are DIY | Not applicable |
| Through proxies/firewalls | Usually fine; WebSocket config needed on proxies | Very good (plain HTTP); disable proxy buffering | Best |
| Good for | Chat, dashboards, collaborative apps, notifications with groups | Simple live feeds, notifications, progress, LLM-style token streams | Infrequent updates, simple clients, very large audiences with caching |

For ClaimsApi: SignalR for the officers' live dashboard (per-hospital groups, two-way "watch this claim"), SSE for a simple status feed, and polling with `ETag`/`If-None-Match` for partner systems that check once a minute.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `IFormFile` binds multipart uploads; it buffers to disk above 64 KB. Stream with `MultipartReader` for very large files.
- Limits stack: Kestrel `MaxRequestBodySize` (about 30 MB), `FormOptions.MultipartBodyLengthLimit` (128 MB), IIS and proxy limits (Nginx 1 MB default).
- Minimal API form/file endpoints require antiforgery by default since .NET 8; `.DisableAntiforgery()` for token APIs.
- Validate size, extension allow-list and magic bytes; never trust `FileName` or `ContentType`; store under a generated name outside `wwwroot`.
- Prefer blob storage in production; disk only on a single server.
- Download with `PhysicalFile`/`File`/`TypedResults.File`; `enableRangeProcessing` gives 206 partial responses.
- SignalR: hubs (transient), strongly typed clients, groups per hospital, `IHubContext` to send from services, after the database commit.
- WebSocket auth uses the `access_token` query string; scale out with Azure SignalR Service or a Redis backplane.
- SSE is one-way over HTTP; .NET 10 adds `TypedResults.ServerSentEvents`.

**Cheat sheet**

```csharp
// Upload
[HttpPost, RequestSizeLimit(10_485_760), RequestFormLimits(MultipartBodyLengthLimit = 10_485_760)]
public async Task<IActionResult> Upload(int claimId, IFormFile file, CancellationToken ct) { /* validate, save */ }
app.MapPost("/api/claims/{id:int}/documents", (int id, IFormFile file) => ...).DisableAntiforgery();
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = 20 * 1024 * 1024);
var storedName = $"{Guid.NewGuid():N}{Path.GetExtension(file.FileName).ToLowerInvariant()}";

// Download
return PhysicalFile(path, "application/pdf", "bill.pdf", enableRangeProcessing: true);
return TypedResults.File(stream, "application/pdf", "bill.pdf", enableRangeProcessing: true);

// SignalR
builder.Services.AddSignalR();                     // .AddStackExchangeRedis(cs) / .AddAzureSignalR()
app.MapHub<ClaimsHub>("/hubs/claims");
public class ClaimsHub : Hub<IClaimsClient> { /* OnConnectedAsync: Groups.AddToGroupAsync(...) */ }
await hub.Clients.Group($"hospital-{claim.HospitalId}").ClaimStatusChanged(change);

// SSE (.NET 10)
app.MapGet("/api/claims/events", (ClaimEventBroadcaster b, CancellationToken ct) =>
    TypedResults.ServerSentEvents(b.Subscribe(ct), eventType: "claimStatusChanged"));
```

**Checklist**

- [ ] Upload `bill.pdf` to a claim with `IFormFile` and return 201 with metadata
- [ ] Configure Kestrel, FormOptions and per-endpoint size limits; explain 413
- [ ] Validate extension and magic bytes; store under a GUID name outside `wwwroot`
- [ ] Save to Azure Blob Storage instead of disk
- [ ] Stream a large upload with `MultipartReader`
- [ ] Download a document with range support and correct `Content-Disposition`
- [ ] Build `ClaimsHub` with hospital groups and push "claim approved" from `ClaimService`
- [ ] Connect from JavaScript with a token and automatic reconnect
- [ ] Explain scale-out with Azure SignalR Service or Redis
- [ ] Implement an SSE endpoint and compare SignalR, SSE and polling

**Interview questions (short answers)**

1. **How do you accept a file upload in ASP.NET Core?** Bind an `IFormFile` (or a collection) from a `multipart/form-data` request.
2. **What limits the upload size?** Kestrel `MaxRequestBodySize` (about 30 MB default), `FormOptions.MultipartBodyLengthLimit` (128 MB), IIS and reverse proxy limits; override with `[RequestSizeLimit]` and `[RequestFormLimits]`.
3. **Why not trust `IFormFile.FileName`?** It is client-controlled and can contain path traversal or invalid characters; generate your own storage name.
4. **How do you verify a file really is a PDF?** Check its magic bytes (`%PDF`) in addition to an extension allow-list; content type headers can be faked.
5. **Where should uploaded files be stored?** Blob storage (or a shared store) in production; never in `wwwroot`; avoid the database for large files.
6. **How do you handle very large uploads?** Stream with `MultipartReader` (or stream the raw body to storage) instead of buffering through `IFormFile`.
7. **What does `enableRangeProcessing` do?** Supports `Range` requests, returning 206 Partial Content for resumable downloads and seeking.
8. **What is SignalR?** A real-time library for server-to-client and client-to-server messaging over WebSockets with fallback to SSE and long polling.
9. **How do you send a SignalR message from a service?** Inject `IHubContext<THub>` (or `IHubContext<THub, TClient>`) and call `Clients.Group(...)`.
10. **What are SignalR groups?** Named sets of connections (e.g. per hospital) that you can message together; membership is per connection.
11. **How do you authenticate SignalR with JWT?** Send the token via `accessTokenFactory`; the server reads `access_token` from the query string in `JwtBearerEvents.OnMessageReceived`.
12. **How do you scale SignalR across servers?** Azure SignalR Service or a Redis backplane (plus sticky sessions when self-hosting).
13. **SSE vs WebSockets?** SSE is one-way server-to-client over plain HTTP with built-in browser reconnection; WebSockets are two-way.
14. **When is polling acceptable?** Infrequent updates, simple or third-party clients, or when responses can be cached with ETags.
15. **Why are SignalR hubs not a place for state?** Hubs are transient (new instance per invocation), and connections can land on different servers.
