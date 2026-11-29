# gRPC Services

How to expose ClaimsApi operations over gRPC: what gRPC is, when to choose it over REST, writing `claims.proto`, implementing the service on top of `IClaimService`, the four call types, .NET clients, deadlines, errors, interceptors, JWT auth, gRPC-Web and JSON transcoding for browsers, reflection, health checks and performance.

## 1. What gRPC Is

**gRPC** is a high-performance RPC (remote procedure call) framework originally from Google, now a CNCF project. Instead of designing URLs and verbs, you define **services with methods** and **messages** in a `.proto` file, and tooling generates strongly typed server base classes and client stubs.

Three building blocks:

| Building block | What it gives you |
| --- | --- |
| **HTTP/2** | One long-lived TCP connection, many concurrent streams (multiplexing), binary framing, header compression (HPACK), bidirectional streaming |
| **Protocol Buffers (protobuf)** | A compact binary serialization format and an interface definition language (IDL). Messages are much smaller and faster to (de)serialize than JSON |
| **Contract-first** | The `.proto` file is the contract. Server and clients in any language are generated from it, so they cannot drift apart |

```mermaid
flowchart LR
    P[claims.proto] -->|Grpc.Tools codegen| S[Server: Claims.ClaimsBase]
    P -->|Grpc.Tools codegen| C[.NET client: Claims.ClaimsClient]
    P -->|protoc| G[Go / Java / Python clients]
    C -- HTTP/2 + protobuf --> S
    G -- HTTP/2 + protobuf --> S
```

ASP.NET Core hosts gRPC natively (since .NET Core 3.0) through `Grpc.AspNetCore`. gRPC services run in the same Kestrel process, pipeline, DI container, logging, auth and health checks as your controllers, so ClaimsApi can serve REST and gRPC side by side.

## 2. REST vs gRPC

| | REST (JSON over HTTP) | gRPC |
| --- | --- | --- |
| Contract | Optional (OpenAPI), often written after the code | Required `.proto`, contract-first |
| Payload | JSON text, human-readable | Protobuf binary, compact, not human-readable |
| Transport | HTTP/1.1 or HTTP/2 | HTTP/2 required (HTTP/3 supported in recent .NET) |
| Style | Resources + verbs (`GET /api/claims/1001`) | Methods (`Claims.GetClaim`) |
| Streaming | Limited (SSE, chunked responses, WebSockets separately) | Built-in server, client and bidirectional streaming |
| Code generation | Optional (NSwag, Kiota, OpenAPI generators) | Built in, first-class in every major language |
| Browser support | Native | Needs gRPC-Web or JSON transcoding |
| Caching | HTTP caching, ETags, CDNs | No HTTP caching (everything is POST) |
| Tooling for humans | curl, browser, Postman | grpcurl, Postman, reflection |
| Errors | HTTP status codes + ProblemDetails | gRPC status codes + `RpcException` |

**Use gRPC when:**

- **Internal service-to-service calls** (microservices behind a gateway), where latency and payload size matter and you control both ends.
- **Streaming**: pushing a feed of claim updates, uploading many records in one call, two-way conversations.
- **Polyglot systems**: a .NET claims service called by a Go fraud-scoring service and a Python analytics job, all generated from one `.proto`.
- **Strict contracts** across teams, with code generation instead of hand-written HTTP clients.
- Constrained networks (mobile, IoT) where smaller payloads help.

**Prefer REST when:** the API is public or consumed by browsers and third parties, you want HTTP caching and CDNs, humans need to explore it with curl, or the team and tooling are REST-centric. A common setup: **REST (or GraphQL) at the edge, gRPC inside**.

## 3. Creating a gRPC Project

```bash
dotnet new grpc -n ClaimsGrpc        # standalone gRPC service template
```

The template creates `Protos/greet.proto`, `Services/GreeterService.cs`, a csproj referencing `Grpc.AspNetCore`, and an `appsettings.json` that sets Kestrel endpoints to HTTP/2:

```json
{
  "Kestrel": {
    "EndpointDefaults": { "Protocols": "Http2" }
  }
}
```

To add gRPC to the **existing ClaimsApi** instead, add the package and map the service next to the controllers:

```bash
dotnet add package Grpc.AspNetCore
```

```csharp
// Program.cs
builder.Services.AddGrpc();
// ...
app.MapControllers();
app.MapGrpcService<ClaimsGrpcService>();
```

**HTTP/2 without TLS:** gRPC needs HTTP/2. Over HTTPS, Kestrel negotiates HTTP/2 via ALPN automatically. Over plain HTTP (common inside a cluster), an endpoint must be HTTP/2-only, because Kestrel cannot negotiate HTTP/1.1 vs HTTP/2 without TLS. If REST and gRPC share one app over plain HTTP, use two ports:

```json
{
  "Kestrel": {
    "Endpoints": {
      "Rest": { "Url": "http://*:5000", "Protocols": "Http1AndHttp2" },
      "Grpc": { "Url": "http://*:5001", "Protocols": "Http2" }
    }
  }
}
```

## 4. Writing claims.proto

```protobuf
// Protos/claims.proto
syntax = "proto3";

option csharp_namespace = "ClaimsApi.Grpc";

package claims.v1;

import "google/protobuf/timestamp.proto";
import "google/protobuf/wrappers.proto";
import "google/protobuf/empty.proto";

service Claims {
  // Unary
  rpc GetClaim (GetClaimRequest) returns (ClaimReply);
  rpc CreateClaim (CreateClaimMessage) returns (ClaimReply);
  rpc ApproveClaim (ApproveClaimMessage) returns (ClaimReply);

  // Server streaming
  rpc StreamClaimsByStatus (StreamClaimsRequest) returns (stream ClaimReply);

  // Client streaming
  rpc BulkCreateClaims (stream CreateClaimMessage) returns (BulkCreateSummary);

  // Bidirectional streaming
  rpc ReviewClaims (stream ReviewDecision) returns (stream ReviewResult);
}

enum ClaimStatus {
  CLAIM_STATUS_UNSPECIFIED = 0;   // proto3 enums must start at 0
  CLAIM_STATUS_PENDING = 1;
  CLAIM_STATUS_APPROVED = 2;
  CLAIM_STATUS_REJECTED = 3;
  CLAIM_STATUS_SETTLED = 4;
}

// protobuf has no decimal type: units + nanos, never double for money
message DecimalValue {
  int64 units = 1;
  sfixed32 nanos = 2;
}

message GetClaimRequest {
  int32 claim_id = 1;
}

message ClaimReply {
  int32 claim_id = 1;
  string policy_no = 2;
  string patient_name = 3;
  string hospital_name = 4;
  string claim_date = 5;               // ISO "2025-05-10" (no DateOnly in protobuf)
  DecimalValue amount = 6;
  DecimalValue approved_amount = 7;    // message field: null when not set
  ClaimStatus status = 8;
}

message CreateClaimMessage {
  int32 policy_id = 1;
  int32 hospital_id = 2;
  string claim_date = 3;
  DecimalValue amount = 4;
}

message ApproveClaimMessage {
  int32 claim_id = 1;
  DecimalValue approved_amount = 2;
}

message StreamClaimsRequest {
  ClaimStatus status = 1;
  google.protobuf.Int32Value hospital_id = 2;   // optional filter (wrapper type)
}

message BulkCreateSummary {
  int32 created = 1;
  int32 failed = 2;
  repeated string errors = 3;
}

message ReviewDecision {
  int32 claim_id = 1;
  oneof decision {
    DecimalValue approve_amount = 2;
    string reject_reason = 3;
  }
}

message ReviewResult {
  int32 claim_id = 1;
  bool success = 2;
  string message = 3;
  google.protobuf.Timestamp processed_at = 4;
}
```

### Syntax essentials

| Concept | Notes |
| --- | --- |
| `package claims.v1;` | Namespaces the service on the wire: full method name is `/claims.v1.Claims/GetClaim`. Version in the package, not the method |
| `option csharp_namespace` | C# namespace of generated code |
| Scalars | `int32`, `int64`, `uint32`, `bool`, `string`, `bytes`, `double`, `float`, `sint32` (efficient negatives), `fixed64`... |
| `repeated` | A list (`RepeatedField<T>` in C#, read-only property you `Add`/`AddRange` to) |
| `map<string, int32>` | Dictionary (`MapField<K,V>`) |
| `oneof` | At most one of several fields is set; C# gets a `DecisionCase` enum |
| `enum` | First value must be `0` and should mean "unspecified". The C# generator strips the prefix: `CLAIM_STATUS_PENDING` becomes `ClaimStatus.Pending` |
| `stream` | Marks a streaming request or response |
| Naming | `snake_case` fields become `PascalCase` C# properties (`claim_id` → `ClaimId`) and `camelCase` JSON names (`claimId`) |

### Field numbers and evolution rules

The **field number**, not the name, identifies a field on the wire. That is what makes protobuf compact and evolvable.

- **Never change the number or type** of an existing field.
- **Never reuse** a deleted field's number or name. Mark them `reserved`:

```protobuf
message ClaimReply {
  reserved 9, 10;
  reserved "old_notes";
  // ...
}
```

- **Adding fields is safe.** Old clients ignore unknown fields; new clients see default values from old servers.
- Numbers 1–15 take one byte to encode: use them for frequent fields.
- Renaming a field is wire-compatible but breaks JSON transcoding and generated code; treat it as breaking for clients.
- For breaking changes, create a new package version (`claims.v2`) and run both side by side.

### Defaults, presence, wrappers and optional

In proto3, scalar fields have **no null**: an unset `int32` reads as `0`, an unset `string` as `""`. You cannot tell "not sent" from "zero" unless you add presence:

| Need | Option | C# type |
| --- | --- | --- |
| Nullable scalar | `google.protobuf.Int32Value hospital_id = 2;` (wrappers.proto) | `int?` |
| Nullable scalar (modern) | `optional int32 hospital_id = 2;` | `int` plus `HasHospitalId` / `ClearHospitalId()` |
| Nullable object | Any message field (e.g. `DecimalValue approved_amount`) | Reference type, `null` when unset |
| Timestamp | `google.protobuf.Timestamp` | `Timestamp`, convert with `ToDateTime()` / `Timestamp.FromDateTime(utc)` |
| Duration | `google.protobuf.Duration` | `Duration`, `ToTimeSpan()` |
| No parameters/result | `google.protobuf.Empty` | `Empty` |

`Timestamp.FromDateTime` requires `DateTimeKind.Utc`; `Timestamp.FromDateTimeOffset` avoids that trap.

**Money:** never use `double` for amounts. The `DecimalValue` message above is the pattern from the Microsoft docs; add conversions in a partial class (generated classes are `partial`):

```csharp
// Grpc/DecimalValue.cs
namespace ClaimsApi.Grpc;

public partial class DecimalValue
{
    private const decimal NanoFactor = 1_000_000_000;

    public DecimalValue(long units, int nanos) { Units = units; Nanos = nanos; }

    public static implicit operator decimal(DecimalValue v) => v.Units + v.Nanos / NanoFactor;

    public static implicit operator DecimalValue(decimal value)
    {
        var units = decimal.ToInt64(value);
        var nanos = decimal.ToInt32((value - units) * NanoFactor);
        return new DecimalValue(units, nanos);
    }
}
```

## 5. Code Generation

`Grpc.AspNetCore` brings `Grpc.Tools`, which runs `protoc` at build time. Register each `.proto` in the csproj and choose what to generate:

```xml
<ItemGroup>
  <PackageReference Include="Grpc.AspNetCore" Version="2.*" />
</ItemGroup>

<ItemGroup>
  <Protobuf Include="Protos\claims.proto" GrpcServices="Server" />
</ItemGroup>
```

| `GrpcServices` | Generates |
| --- | --- |
| `Server` | Message classes + abstract `Claims.ClaimsBase` |
| `Client` | Message classes + `Claims.ClaimsClient` |
| `Both` | Both (e.g. integration tests in the same project) |
| `None` | Messages only (shared contracts library) |

Generated code lands in `obj/` and is rebuilt on every build; never edit it. To share contracts, put the `.proto` files in one place (a shared folder, a NuGet package, or a git submodule) and reference them from each project, e.g. `<Protobuf Include="..\Contracts\claims.proto" GrpcServices="Client" Link="Protos\claims.proto" />`.

## 6. Implementing ClaimsGrpcService

The gRPC service is a thin adapter, exactly like a controller: map protobuf messages to DTOs, call `IClaimService`, map results back. Business rules stay in the service layer.

```csharp
// Grpc/ClaimsGrpcService.cs
using ClaimsApi.Data;
using ClaimsApi.Dtos;
using ClaimsApi.Services;
using Google.Protobuf.WellKnownTypes;
using Grpc.Core;
using Microsoft.EntityFrameworkCore;

namespace ClaimsApi.Grpc;

public class ClaimsGrpcService(
    IClaimService claims,
    ClaimsDbContext db,
    ILogger<ClaimsGrpcService> logger) : Claims.ClaimsBase
{
    public override async Task<ClaimReply> GetClaim(GetClaimRequest request, ServerCallContext context)
    {
        var dto = await claims.GetByIdAsync(request.ClaimId, context.CancellationToken)
            ?? throw new RpcException(new Status(StatusCode.NotFound, $"Claim {request.ClaimId} not found."));
        return ClaimMapping.ToReply(dto);
    }

    public override async Task<ClaimReply> CreateClaim(CreateClaimMessage request, ServerCallContext context)
    {
        var result = await claims.CreateAsync(ClaimMapping.ToRequest(request), context.CancellationToken);
        return ClaimMapping.ToReply(result.Unwrap());
    }

    public override async Task<ClaimReply> ApproveClaim(ApproveClaimMessage request, ServerCallContext context)
    {
        var result = await claims.ApproveAsync(
            request.ClaimId, new ApproveClaimRequest(request.ApprovedAmount), context.CancellationToken);
        return ClaimMapping.ToReply(result.Unwrap());
    }
}
```

Mapping helpers:

```csharp
// Grpc/ClaimMapping.cs
using System.Globalization;
using ClaimsApi.Dtos;
using Grpc.Core;
using ProtoClaimStatus = ClaimsApi.Grpc.ClaimStatus;

namespace ClaimsApi.Grpc;

public static class ClaimMapping
{
    public static ClaimReply ToReply(ClaimDto d) => new()
    {
        ClaimId = d.ClaimId,
        PolicyNo = d.PolicyNo,
        PatientName = d.PatientName,
        HospitalName = d.HospitalName,
        ClaimDate = d.ClaimDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        Amount = d.Amount,                                   // implicit decimal -> DecimalValue
        ApprovedAmount = d.ApprovedAmount is { } a ? a : null,
        Status = Enum.Parse<ProtoClaimStatus>(d.Status)      // "Settled" -> ClaimStatus.Settled
    };

    public static CreateClaimRequest ToRequest(CreateClaimMessage m) => new(
        m.PolicyId,
        m.HospitalId,
        DateOnly.ParseExact(m.ClaimDate, "yyyy-MM-dd", CultureInfo.InvariantCulture),
        m.Amount ?? throw new RpcException(new Status(StatusCode.InvalidArgument, "amount is required.")));
}
```

Things to note:

- Override methods take the request and a **`ServerCallContext`** (cancellation token, deadline, request headers, peer, `GetHttpContext()`).
- Services are registered **scoped** by default (one instance per call), so injecting a scoped `ClaimsDbContext` is fine.
- Setting a message field to `null` is allowed (it means "not set"), but assigning `null` to a **string** or **repeated** field throws. Use `""` or skip the assignment.
- Inside `namespace ClaimsApi.Grpc`, a qualified name starting with `Grpc.` resolves to `ClaimsApi.Grpc`, not the `Grpc.Core` library. Import `Grpc.Core` with a `using` at the top of the file (as above) instead of writing `Grpc.Core.Status` inline, or pick a namespace such as `ClaimsApi.GrpcServices`.
- `Models.ClaimStatus` (the entity enum) and the generated `ClaimsApi.Grpc.ClaimStatus` share a name; qualify one or use an alias such as `using ProtoClaimStatus = ClaimsApi.Grpc.ClaimStatus;`.
- Invalid `claim_date` strings throw `FormatException`; validate first or let the error interceptor convert it (section 10).

## 7. The Four Call Types

```mermaid
flowchart LR
    subgraph Unary
      A1[1 request] --> A2[1 response]
    end
    subgraph ServerStreaming[Server streaming]
      B1[1 request] --> B2[many responses]
    end
    subgraph ClientStreaming[Client streaming]
      C1[many requests] --> C2[1 response]
    end
    subgraph Bidi[Bidirectional]
      D1[many requests] <--> D2[many responses]
    end
```

**Unary** (`GetClaim`): shown above. Request in, response out; the gRPC equivalent of a REST call.

**Server streaming**: stream every claim with a given status. The server writes to an `IServerStreamWriter<T>` as rows arrive from SQL Server, so memory stays flat even for large result sets.

```csharp
public override async Task StreamClaimsByStatus(
    StreamClaimsRequest request,
    IServerStreamWriter<ClaimReply> responseStream,
    ServerCallContext context)
{
    var status = Enum.Parse<Models.ClaimStatus>(request.Status.ToString());   // Pending, Approved...
    var query = db.Claims.AsNoTracking().Where(c => c.Status == status);
    if (request.HospitalId is int hospitalId)                                   // Int32Value -> int?
        query = query.Where(c => c.HospitalId == hospitalId);

    var rows = query
        .OrderBy(c => c.ClaimId)
        .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                                  c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
        .AsAsyncEnumerable();

    await foreach (var dto in rows.WithCancellation(context.CancellationToken))
        await responseStream.WriteAsync(ClaimMapping.ToReply(dto), context.CancellationToken);
}
```

Only one write may be in progress at a time on a stream; always `await` each `WriteAsync`. The method returning ends the stream.

**Client streaming**: bulk upload claims from a hospital system. The client sends many messages; the server replies once at the end.

```csharp
public override async Task<BulkCreateSummary> BulkCreateClaims(
    IAsyncStreamReader<CreateClaimMessage> requestStream,
    ServerCallContext context)
{
    var summary = new BulkCreateSummary();
    await foreach (var msg in requestStream.ReadAllAsync(context.CancellationToken))
    {
        var result = await claims.CreateAsync(ClaimMapping.ToRequest(msg), context.CancellationToken);
        if (result.Ok) summary.Created++;
        else { summary.Failed++; summary.Errors.Add($"policy {msg.PolicyId}: {result.Message}"); }
    }
    return summary;
}
```

**Bidirectional streaming**: a claims officer's review screen sends approve/reject decisions and gets a result for each one immediately, on one open call. Reading and writing are independent; here we respond per message.

```csharp
public override async Task ReviewClaims(
    IAsyncStreamReader<ReviewDecision> requestStream,
    IServerStreamWriter<ReviewResult> responseStream,
    ServerCallContext context)
{
    await foreach (var d in requestStream.ReadAllAsync(context.CancellationToken))
    {
        var result = d.DecisionCase switch
        {
            ReviewDecision.DecisionOneofCase.ApproveAmount =>
                await claims.ApproveAsync(d.ClaimId, new ApproveClaimRequest(d.ApproveAmount), context.CancellationToken),
            ReviewDecision.DecisionOneofCase.RejectReason =>
                await claims.RejectAsync(d.ClaimId, context.CancellationToken),
            _ => ServiceResult<ClaimDto>.Invalid("No decision supplied.")
        };

        await responseStream.WriteAsync(new ReviewResult
        {
            ClaimId = d.ClaimId,
            Success = result.Ok,
            Message = result.Ok ? $"Claim {d.ClaimId} is now {result.Value!.Status}" : result.Message ?? result.Error.ToString(),
            ProcessedAt = Timestamp.FromDateTimeOffset(DateTimeOffset.UtcNow)
        }, context.CancellationToken);
    }
}
```

| Call type | ClaimsApi example | Alternative in REST |
| --- | --- | --- |
| Unary | `GetClaim`, `ApproveClaim` | Normal request/response |
| Server streaming | `StreamClaimsByStatus`, live status feed | Pagination, SSE |
| Client streaming | `BulkCreateClaims` | Batch endpoint with a JSON array, file upload |
| Bidirectional | `ReviewClaims` | WebSockets / SignalR |

## 8. A .NET Client with the Client Factory

Packages for a client project (for example a `ClaimsPortal` app that calls ClaimsApi):

```bash
dotnet add package Grpc.Net.ClientFactory   # includes Grpc.Net.Client
dotnet add package Google.Protobuf
dotnet add package Grpc.Tools               # codegen at build time (PrivateAssets=all)
```

```xml
<Protobuf Include="Protos\claims.proto" GrpcServices="Client" />
```

**Register with `AddGrpcClient`**: this integrates with `IHttpClientFactory`, so channels and handlers are pooled and reused, and you get logging and `DelegatingHandler` support.

```csharp
using ClaimsApi.Grpc;

builder.Services
    .AddGrpcClient<Claims.ClaimsClient>(o =>
    {
        o.Address = new Uri(builder.Configuration["Services:ClaimsApi"]!);   // https://claims-api:5001
    })
    .EnableCallContextPropagation(o => o.SuppressContextNotFoundErrors = true) // forward deadline + cancellation when called inside a gRPC call
    .AddStandardResilienceHandler();                                           // optional, see Calling Other APIs page
```

Inject and call:

```csharp
public class ClaimsReportService(Claims.ClaimsClient client)
{
    public async Task<ClaimReply> GetAsync(int id, CancellationToken ct) =>
        await client.GetClaimAsync(new GetClaimRequest { ClaimId = id }, cancellationToken: ct);

    // Server streaming
    public async Task<List<ClaimReply>> PendingAsync(CancellationToken ct)
    {
        using var call = client.StreamClaimsByStatus(new StreamClaimsRequest { Status = ClaimStatus.Pending }, cancellationToken: ct);
        var list = new List<ClaimReply>();
        await foreach (var claim in call.ResponseStream.ReadAllAsync(ct))
            list.Add(claim);
        return list;          // 1002, 1007
    }

    // Client streaming
    public async Task<BulkCreateSummary> UploadAsync(IEnumerable<CreateClaimMessage> rows, CancellationToken ct)
    {
        using var call = client.BulkCreateClaims(cancellationToken: ct);
        foreach (var row in rows)
            await call.RequestStream.WriteAsync(row, ct);
        await call.RequestStream.CompleteAsync();   // tell the server we are done
        return await call;                          // AsyncClientStreamingCall is awaitable
    }

    // Bidirectional
    public async Task ReviewAsync(CancellationToken ct)
    {
        using var call = client.ReviewClaims(cancellationToken: ct);
        var reader = Task.Run(async () =>
        {
            await foreach (var r in call.ResponseStream.ReadAllAsync(ct))
                Console.WriteLine($"{r.ClaimId}: {r.Message}");
        }, ct);

        await call.RequestStream.WriteAsync(new ReviewDecision { ClaimId = 1002, ApproveAmount = 100000m }, ct);
        await call.RequestStream.WriteAsync(new ReviewDecision { ClaimId = 1007, RejectReason = "Not covered" }, ct);
        await call.RequestStream.CompleteAsync();
        await reader;
    }
}
```

Every unary method has a sync version (`GetClaim`) and an async one (`GetClaimAsync`); always use async in server code.

**Without DI** (console apps, tests), create a channel once and reuse it; channels are expensive, clients are cheap:

```csharp
using var channel = GrpcChannel.ForAddress("https://localhost:5001");
var client = new Claims.ClaimsClient(channel);
var claim = await client.GetClaimAsync(new GetClaimRequest { ClaimId = 1001 });
Console.WriteLine($"{claim.ClaimId} {claim.Status} {(decimal)claim.Amount}");  // 1001 Settled 45000
```

## 9. Deadlines and Cancellation

gRPC has no default timeout: a call without a deadline can wait forever. Set a **deadline** (an absolute UTC time) on every call:

```csharp
try
{
    var claim = await client.GetClaimAsync(
        new GetClaimRequest { ClaimId = 1002 },
        deadline: DateTime.UtcNow.AddSeconds(3),
        cancellationToken: ct);
}
catch (RpcException ex) when (ex.StatusCode == StatusCode.DeadlineExceeded)
{
    logger.LogWarning("ClaimsApi did not answer within 3 seconds");
}
```

- The deadline is sent to the server in the `grpc-timeout` header. When it passes, the server's `context.CancellationToken` fires, so passing that token to EF Core and `HttpClient` stops wasted work.
- `context.Deadline` on the server tells you how much time is left.
- **Deadline propagation**: with `EnableCallContextPropagation()`, a gRPC service that calls another gRPC service passes on the remaining deadline and cancellation automatically.
- Cancelling the client `CancellationToken` sends a cancellation to the server and the client sees `StatusCode.Cancelled`.
- A default deadline can be applied with a client interceptor, or a `MaxTimeout`-style policy via `HttpClient.Timeout` (less precise; prefer per-call deadlines).

## 10. Status Codes and Error Handling

gRPC calls return a **status code** plus an optional detail string and trailers, not an HTTP status. On the server you signal errors by throwing **`RpcException`**; unhandled exceptions become `StatusCode.Unknown` with a generic message (details are hidden unless `EnableDetailedErrors` is on, which you only do in development).

| gRPC status | Meaning | Closest HTTP | ClaimsApi use |
| --- | --- | --- | --- |
| `OK` | Success | 200 | |
| `InvalidArgument` | Bad input regardless of state | 400 | Amount ≤ 0, bad date format |
| `FailedPrecondition` | Valid input, wrong state | 400/409 | Approving a claim that is not `Pending` |
| `NotFound` | Entity missing | 404 | Claim 9999 |
| `AlreadyExists` | Duplicate | 409 | |
| `Unauthenticated` | No/invalid credentials | 401 | Missing JWT |
| `PermissionDenied` | Authenticated but not allowed | 403 | `Viewer` tries to approve |
| `ResourceExhausted` | Quota/rate limit, message too large | 429 | |
| `DeadlineExceeded` | Deadline passed | 504 | |
| `Cancelled` | Caller cancelled | 499 | |
| `Unavailable` | Server down, transient; safe to retry | 503 | |
| `Internal` / `Unknown` | Server bug | 500 | Unhandled exception |
| `Unimplemented` | Method not implemented | 501 | Calling a method the server does not override |

Map the `ServiceResult<T>` from the Building a CRUD API page in one place:

```csharp
// Grpc/ServiceResultExtensions.cs
using ClaimsApi.Services;
using Grpc.Core;

namespace ClaimsApi.Grpc;

public static class ServiceResultExtensions
{
    public static T Unwrap<T>(this ServiceResult<T> r) => r.Error switch
    {
        ServiceError.None     => r.Value!,
        ServiceError.NotFound => throw new RpcException(new Status(StatusCode.NotFound, r.Message ?? "Not found.")),
        ServiceError.Invalid  => throw new RpcException(new Status(StatusCode.InvalidArgument, r.Message!)),
        ServiceError.Conflict => throw new RpcException(new Status(StatusCode.FailedPrecondition, r.Message!)),
        _ => throw new RpcException(new Status(StatusCode.Internal, "Unexpected error."))
    };
}
```

Client side:

```csharp
try
{
    await client.ApproveClaimAsync(new ApproveClaimMessage { ClaimId = 1001, ApprovedAmount = 40000m });
}
catch (RpcException ex)
{
    Console.WriteLine($"{ex.StatusCode}: {ex.Status.Detail}");
    // FailedPrecondition: Only a pending claim can be approved.
}
```

For structured error details (field violations, retry info), the `Grpc.StatusProto` package supports Google's rich error model (`google.rpc.Status` in trailers) via `RpcException` helpers.

**Retries**: configure a retry policy for transient codes on the channel with `ServiceConfig` (`MethodConfig` + `RetryPolicy` with `RetryableStatusCodes = { StatusCode.Unavailable }`). Only retry idempotent methods; `GetClaim` yes, `CreateClaim` no.

## 11. Interceptors

Interceptors are gRPC's middleware: they wrap calls for logging, metrics, error mapping or auth. Server interceptors derive from `Grpc.Core.Interceptors.Interceptor` and override the handler for each call type.

```csharp
// Grpc/LoggingInterceptor.cs
using System.Diagnostics;
using Grpc.Core;
using Grpc.Core.Interceptors;

namespace ClaimsApi.Grpc;

public class LoggingInterceptor(ILogger<LoggingInterceptor> logger) : Interceptor
{
    public override async Task<TResponse> UnaryServerHandler<TRequest, TResponse>(
        TRequest request, ServerCallContext context, UnaryServerMethod<TRequest, TResponse> continuation)
    {
        var sw = Stopwatch.StartNew();
        try
        {
            var response = await continuation(request, context);
            logger.LogInformation("gRPC {Method} OK in {Elapsed} ms", context.Method, sw.ElapsedMilliseconds);
            return response;
        }
        catch (RpcException ex)
        {
            logger.LogWarning("gRPC {Method} {Status}: {Detail}", context.Method, ex.StatusCode, ex.Status.Detail);
            throw;
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException)
        {
            throw new RpcException(new Status(StatusCode.InvalidArgument, ex.Message));
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "gRPC {Method} failed", context.Method);
            throw new RpcException(new Status(StatusCode.Internal, "An unexpected error occurred."));
        }
    }

    // Also override ServerStreamingServerHandler, ClientStreamingServerHandler, DuplexStreamingServerHandler as needed
}
```

```csharp
builder.Services.AddGrpc(o =>
{
    o.Interceptors.Add<LoggingInterceptor>();     // global, resolved from DI
    o.EnableDetailedErrors = builder.Environment.IsDevelopment();
    o.MaxReceiveMessageSize = 4 * 1024 * 1024;    // 4 MB is the default
});

// or per service
builder.Services.AddGrpc().AddServiceOptions<ClaimsGrpcService>(o => o.Interceptors.Add<LoggingInterceptor>());
```

Client interceptors override `AsyncUnaryCall` etc. and are added with `.AddInterceptor<T>()` on `AddGrpcClient`. Because gRPC runs inside ASP.NET Core, normal middleware also sees each call (as an HTTP/2 POST to `/claims.v1.Claims/GetClaim`), but interceptors see typed messages and gRPC status codes.

## 12. Authentication and Authorization with JWT

gRPC uses the same authentication and authorization as the rest of ClaimsApi (see the Authentication with JWT and Authorization pages). The token travels as **metadata** (gRPC's name for headers): `authorization: Bearer <token>`.

**Server**: nothing gRPC-specific beyond attributes.

```csharp
app.UseAuthentication();
app.UseAuthorization();
app.MapGrpcService<ClaimsGrpcService>();

[Authorize]
public class ClaimsGrpcService(...) : Claims.ClaimsBase
{
    [Authorize(Policy = "CanApproveClaims")]
    public override async Task<ClaimReply> ApproveClaim(ApproveClaimMessage request, ServerCallContext context)
    {
        var user = context.GetHttpContext().User;     // ClaimsPrincipal
        logger.LogInformation("{User} approving claim {ClaimId}", user.Identity?.Name, request.ClaimId);
        // ...
    }
}
```

Failed authentication returns `Unauthenticated`; failed authorization returns `PermissionDenied`.

**Client, per call** with metadata:

```csharp
var headers = new Metadata { { "Authorization", $"Bearer {token}" } };
var claim = await client.GetClaimAsync(new GetClaimRequest { ClaimId = 1002 }, headers);
```

**Client, every call** with call credentials on the factory:

```csharp
builder.Services
    .AddGrpcClient<Claims.ClaimsClient>(o => o.Address = new Uri("https://claims-api:5001"))
    .AddCallCredentials(async (context, metadata, sp) =>
    {
        var tokens = sp.GetRequiredService<ITokenProvider>();
        metadata.Add("Authorization", $"Bearer {await tokens.GetTokenAsync()}");
    });
```

Call credentials are only sent over TLS by default; for plain HTTP inside a trusted network you must opt in (`UnsafeUseInsecureChannelCallCredentials` on the channel/client options). Client certificates (mTLS) are another common option for service-to-service gRPC.

## 13. Browsers: gRPC-Web and JSON Transcoding

Browsers cannot control HTTP/2 framing or read trailers, so they cannot speak native gRPC. Two solutions:

### gRPC-Web

A variant of the protocol that works over HTTP/1.1 and HTTP/2 and that browser JavaScript can call through a generated gRPC-Web client (or Blazor WebAssembly with `GrpcWebHandler`). Server streaming works; client and bidirectional streaming do not.

```bash
dotnet add package Grpc.AspNetCore.Web
```

```csharp
app.UseGrpcWeb(new GrpcWebOptions { DefaultEnabled = true });   // after UseRouting, before endpoints
app.MapGrpcService<ClaimsGrpcService>();                        // or .EnableGrpcWeb() per service
// Browsers on another origin also need CORS that exposes grpc-status, grpc-message, grpc-encoding
```

### JSON transcoding (.NET 7+)

`Microsoft.AspNetCore.Grpc.JsonTranscoding` exposes the **same** gRPC service as a RESTful JSON API, driven by `google.api.http` annotations in the `.proto`. One implementation, two protocols.

```bash
dotnet add package Microsoft.AspNetCore.Grpc.JsonTranscoding
```

```csharp
builder.Services.AddGrpc().AddJsonTranscoding();
```

Copy `google/api/annotations.proto` and `google/api/http.proto` (from the googleapis repo) into `Protos/google/api/`, then annotate:

```protobuf
import "google/api/annotations.proto";

service Claims {
  rpc GetClaim (GetClaimRequest) returns (ClaimReply) {
    option (google.api.http) = { get: "/v1/claims/{claim_id}" };
  }
  rpc ApproveClaim (ApproveClaimMessage) returns (ClaimReply) {
    option (google.api.http) = { post: "/v1/claims/{claim_id}/approve", body: "*" };
  }
  rpc StreamClaimsByStatus (StreamClaimsRequest) returns (stream ClaimReply) {
    option (google.api.http) = { get: "/v1/claims:stream" };   // status=... as query string
  }
}
```

```http
GET /v1/claims/1001

HTTP/1.1 200 OK
Content-Type: application/json

{
  "claimId": 1001,
  "policyNo": "POL-1001",
  "patientName": "Ravi Kumar",
  "hospitalName": "City Care",
  "claimDate": "2025-05-10",
  "amount": { "units": "45000", "nanos": 0 },
  "approvedAmount": { "units": "40000", "nanos": 0 },
  "status": "CLAIM_STATUS_SETTLED"
}
```

Notice the protobuf JSON conventions: `int64` serializes as a string, enums use their proto names, and `DecimalValue` is an object. That is why public REST APIs are usually still hand-written controllers; transcoding fits internal or partner APIs where "good enough REST" from the gRPC contract is valuable. Server streaming is transcoded as a stream of JSON objects; client and bidirectional streaming are not supported. OpenAPI for transcoded endpoints is available through `Microsoft.AspNetCore.Grpc.Swagger` (Swashbuckle-based); check current docs for built-in OpenAPI support in your .NET version.

| | Native gRPC | gRPC-Web | JSON transcoding |
| --- | --- | --- | --- |
| Clients | Any gRPC client | Browser JS / Blazor WASM with gRPC-Web client | Anything that speaks HTTP + JSON |
| Format | Protobuf | Protobuf (or base64 text) | JSON |
| Streaming | All four | Server streaming only | Server streaming only |
| Extra setup | None | `UseGrpcWeb`, CORS | Annotations, google/api protos |

## 14. Reflection and Testing with grpcurl and Postman

**Server reflection** lets tools discover services and message shapes at runtime, so they do not need the `.proto` file. Enable it in development only:

```bash
dotnet add package Grpc.AspNetCore.Server.Reflection
```

```csharp
builder.Services.AddGrpcReflection();
// ...
if (app.Environment.IsDevelopment())
    app.MapGrpcReflectionService();
```

**grpcurl** (curl for gRPC):

```bash
grpcurl localhost:5001 list
# claims.v1.Claims
# grpc.reflection.v1alpha.ServerReflection

grpcurl localhost:5001 describe claims.v1.Claims

grpcurl -d '{"claim_id": 1001}' localhost:5001 claims.v1.Claims/GetClaim

grpcurl -d '{"status": "CLAIM_STATUS_PENDING"}' localhost:5001 claims.v1.Claims/StreamClaimsByStatus

# plain-text HTTP/2 endpoint: add -plaintext; with JWT:
grpcurl -plaintext -H "authorization: Bearer $TOKEN" -d '{"claim_id": 1002}' localhost:5001 claims.v1.Claims/GetClaim
```

Without reflection, pass the contract: `grpcurl -import-path Protos -proto claims.proto ...`.

**Postman** has a gRPC request type: enter the server URL, load the `.proto` or use reflection, pick the method, and edit the message as JSON. It supports all four call types and metadata. **grpcui** gives a browser UI on top of reflection.

**Integration tests** use `WebApplicationFactory` (see the Testing Web APIs page) with a channel over the in-memory test server:

```csharp
var channel = GrpcChannel.ForAddress(factory.Server.BaseAddress,
    new GrpcChannelOptions { HttpHandler = factory.Server.CreateHandler() });
var client = new Claims.ClaimsClient(channel);
var reply = await client.GetClaimAsync(new GetClaimRequest { ClaimId = 1001 });
Assert.Equal(ClaimStatus.Settled, reply.Status);
```

## 15. Health Checks

The standard gRPC health checking protocol (`grpc.health.v1.Health`, implemented in `Grpc.HealthCheck`) is what Kubernetes gRPC probes, load balancers and grpcurl understand. `Grpc.AspNetCore.HealthChecks` wires it to ASP.NET Core health checks, so the same checks from the Health Checks & Observability page report over gRPC:

```bash
dotnet add package Grpc.AspNetCore.HealthChecks
```

```csharp
builder.Services.AddGrpcHealthChecks()
    .AddDbContextCheck<ClaimsDbContext>("claims-db");

app.MapGrpcHealthChecksService();
```

```bash
grpcurl -plaintext localhost:5001 grpc.health.v1.Health/Check
# { "status": "SERVING" }
```

```yaml
# Kubernetes probe (native gRPC probes)
livenessProbe:
  grpc:
    port: 5001
```

## 16. Performance Notes

- **Reuse channels.** A `GrpcChannel` holds HTTP/2 connections; creating one per call is the most common performance bug. `AddGrpcClient` handles this for you.
- **Connection concurrency limit.** An HTTP/2 connection allows a limited number of concurrent streams (often 100). Under heavy load set `SocketsHttpHandler.EnableMultipleHttp2Connections = true` so the client opens more connections instead of queuing.
- **Keepalive pings** (`KeepAlivePingDelay`, `KeepAlivePingTimeout` on `SocketsHttpHandler`) keep idle connections alive through proxies and detect dead ones, useful for long-lived streams.
- **Load balancing.** HTTP/2 connections are long-lived, so L4 (TCP) load balancers pin a client to one pod. Use an L7 proxy that understands gRPC (Envoy, YARP, Linkerd/Istio) or client-side load balancing (`dns:///` addresses with a load-balancing policy in Grpc.Net.Client).
- **Message size**: default max receive size is 4 MB. For big data, stream chunks rather than raising limits.
- **Streaming vs many unary calls**: streams avoid per-call overhead for high-frequency messages, but they are harder to load-balance and retry. Prefer unary unless you need streaming.
- **Compression**: `ResponseCompressionAlgorithm = "gzip"` reduces bandwidth for large text-heavy messages at some CPU cost.
- **Avoid `double` for money, but do use protobuf types** rather than embedding JSON strings in `string` fields; that throws away the benefits.
- Typical results: protobuf messages are several times smaller than JSON and gRPC has lower latency per call, but for chatty CRUD over the internet the difference is often dominated by network and database time. Measure (see the Performance page) before switching.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- gRPC = HTTP/2 + Protocol Buffers + contract-first code generation; best for internal, streaming and polyglot service-to-service calls.
- The `.proto` file is the contract; field **numbers** identify fields on the wire. Never change or reuse them; use `reserved`.
- proto3 scalars have no null; use wrappers, `optional`, or message fields for presence. Enums start at 0 (`UNSPECIFIED`).
- No decimal or date types in protobuf: use a `DecimalValue` message for money and strings or `google.type.Date` for dates; `Timestamp` for instants.
- `<Protobuf Include="..." GrpcServices="Server|Client|Both" />` generates `Claims.ClaimsBase` and `Claims.ClaimsClient`.
- The gRPC service is an adapter over `IClaimService`; map `ServiceResult` errors to `RpcException` status codes.
- Four call types: unary, server streaming, client streaming, bidirectional.
- Always set deadlines; pass `context.CancellationToken` downstream; enable call context propagation.
- Same auth as REST: `[Authorize]`, JWT in `authorization` metadata.
- Browsers need gRPC-Web or JSON transcoding; neither supports client or bidirectional streaming.
- Reflection for grpcurl/Postman in development; gRPC health checking protocol for probes.

**Cheat sheet**

```csharp
// Server
builder.Services.AddGrpc(o => { o.Interceptors.Add<LoggingInterceptor>(); o.EnableDetailedErrors = isDev; });
builder.Services.AddGrpcReflection();
builder.Services.AddGrpcHealthChecks().AddDbContextCheck<ClaimsDbContext>();
builder.Services.AddGrpc().AddJsonTranscoding();         // Microsoft.AspNetCore.Grpc.JsonTranscoding
app.UseGrpcWeb(new GrpcWebOptions { DefaultEnabled = true });
app.MapGrpcService<ClaimsGrpcService>();
app.MapGrpcReflectionService();
app.MapGrpcHealthChecksService();

public class ClaimsGrpcService(IClaimService claims) : Claims.ClaimsBase
{
    public override async Task<ClaimReply> GetClaim(GetClaimRequest r, ServerCallContext ctx) =>
        ClaimMapping.ToReply(await claims.GetByIdAsync(r.ClaimId, ctx.CancellationToken)
            ?? throw new RpcException(new Status(StatusCode.NotFound, "Not found")));
}
// streaming signatures
Task M(Req r, IServerStreamWriter<Res> responseStream, ServerCallContext ctx);          // server streaming
Task<Res> M(IAsyncStreamReader<Req> requestStream, ServerCallContext ctx);             // client streaming
Task M(IAsyncStreamReader<Req> requestStream, IServerStreamWriter<Res> responseStream, ServerCallContext ctx); // bidi

// Client
builder.Services.AddGrpcClient<Claims.ClaimsClient>(o => o.Address = new Uri(url))
    .EnableCallContextPropagation()
    .AddCallCredentials((ctx, md) => { md.Add("Authorization", $"Bearer {token}"); return Task.CompletedTask; });
await client.GetClaimAsync(req, deadline: DateTime.UtcNow.AddSeconds(3), cancellationToken: ct);
await foreach (var c in call.ResponseStream.ReadAllAsync(ct)) { }
await call.RequestStream.WriteAsync(msg); await call.RequestStream.CompleteAsync();
```

```xml
<Protobuf Include="Protos\claims.proto" GrpcServices="Server" />
```

```bash
dotnet new grpc -n ClaimsGrpc
grpcurl -plaintext -d '{"claim_id":1001}' localhost:5001 claims.v1.Claims/GetClaim
```

**Checklist**

- [ ] Write `claims.proto` with a package version, enums starting at 0, and a `DecimalValue` for money
- [ ] Generate server code with `<Protobuf GrpcServices="Server">` and implement `ClaimsGrpcService` over `IClaimService`
- [ ] Implement server streaming (`StreamClaimsByStatus`) with `AsAsyncEnumerable`
- [ ] Implement client streaming (`BulkCreateClaims`) and bidirectional streaming (`ReviewClaims`)
- [ ] Map `ServiceResult` errors to `RpcException` status codes and add a logging interceptor
- [ ] Register a typed client with `AddGrpcClient` and always pass a deadline
- [ ] Protect methods with `[Authorize]` and send the JWT via call credentials
- [ ] Expose `GetClaim` over REST with JSON transcoding, or enable gRPC-Web for a browser
- [ ] Enable reflection in development and call methods with grpcurl or Postman
- [ ] Add gRPC health checks and a Kubernetes gRPC probe

**Interview questions (short answers)**

1. **What is gRPC?** An RPC framework using HTTP/2 for transport and Protocol Buffers for contracts and binary serialization, with generated clients and servers in many languages.
2. **When would you choose gRPC over REST?** Internal service-to-service calls needing low latency and strict contracts, streaming scenarios, and polyglot systems. REST stays better for public and browser-facing APIs.
3. **Why does gRPC need HTTP/2?** It relies on multiplexed streams, binary framing, and trailers (for the final status), which HTTP/1.1 does not provide.
4. **What is the role of field numbers in protobuf?** They identify fields in the binary encoding; names are not sent. Changing or reusing a number breaks compatibility.
5. **How do you remove a field safely?** Delete it and add its number and name to `reserved` so they are never reused.
6. **How do you represent null in proto3?** Wrapper types (`Int32Value`), the `optional` keyword, or a message-typed field; plain scalars default to zero values.
7. **How do you send a decimal amount?** Protobuf has no decimal; use a custom `units` + `nanos` message (or a string), never `double` for money.
8. **What are the four gRPC call types?** Unary, server streaming, client streaming, and bidirectional streaming.
9. **How do you report an error from a gRPC service?** Throw `RpcException` with a `Status(StatusCode, detail)`; the client catches `RpcException` and reads `StatusCode`.
10. **What is a deadline and why set one?** An absolute time by which the call must finish; without it a call can hang forever. The server sees it as a cancelled `CancellationToken`, and it can propagate to downstream calls.
11. **What is an interceptor?** gRPC middleware that wraps calls (per call type) on the server or client, for logging, metrics, error mapping, or adding headers.
12. **How do you authenticate gRPC calls?** Same ASP.NET Core auth: send `authorization: Bearer <jwt>` as metadata (often via call credentials) and use `[Authorize]` on the service or methods. mTLS is also common.
13. **How can a browser call a gRPC service?** Through gRPC-Web (`UseGrpcWeb`) or JSON transcoding (`AddJsonTranscoding` with `google.api.http` annotations). Neither supports client or bidirectional streaming.
14. **Why should you reuse `GrpcChannel`?** It owns HTTP/2 connections; creating one per call wastes connections and adds latency. `AddGrpcClient` manages this.
15. **Why can gRPC load balancing be tricky?** Long-lived HTTP/2 connections pin to one backend with L4 balancers; use an L7 gRPC-aware proxy or client-side load balancing.
