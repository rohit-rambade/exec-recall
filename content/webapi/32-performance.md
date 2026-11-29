# Performance

How to make ClaimsApi fast and keep it fast: measure first (BenchmarkDotNet, load tests, dotnet-counters and dotnet-trace), then fix the usual suspects in order of payoff: database queries, caching, response compression, allocations and serialisation, async and the thread pool, Kestrel limits, and finally minimal APIs, Native AOT and HTTP/2/3.

## 1. Measure First

Guessing is the most common performance mistake. Most API slowness is in the **database** or **external calls**, not in C# code. Follow this loop:

1. Define a target: "p95 of `GET /api/claims` under 100 ms at 500 requests/sec".
2. Measure the current state with a load test and telemetry (see the Health Checks & Observability page).
3. Find the bottleneck with traces, counters or a profiler.
4. Fix one thing, measure again, keep the change only if it helps.

**Look at percentiles, not averages.** An average of 40 ms can hide a p99 of 3 seconds that users feel.

| Tool | Measures | When |
| --- | --- | --- |
| BenchmarkDotNet | One method's time and allocations, micro level | Comparing two implementations of a hot function |
| k6, bombardier, NBomber, JMeter | Whole API under load: RPS, latency percentiles, errors | Before release, capacity planning, regressions |
| `dotnet-counters` | Live runtime and ASP.NET Core counters | Watching CPU, GC, thread pool, request rate during a load test |
| `dotnet-trace` / Visual Studio profiler / PerfView | CPU and allocation profile | Finding which code burns CPU or allocates |
| `dotnet-dump`, `dotnet-gcdump` | Memory snapshots | Memory leaks, hangs |
| OpenTelemetry traces | Time per span (EF query, HTTP call) | Production: which dependency is slow |

### BenchmarkDotNet

```csharp
using BenchmarkDotNet.Attributes;
using BenchmarkDotNet.Running;
using System.Text.Json;

[MemoryDiagnoser]
public class SerializationBenchmarks
{
    private readonly ClaimDto _dto = new(1001, "POL-1001", "Ravi Kumar", "City Care",
        new DateOnly(2025, 5, 10), 45000, 40000, "Settled");

    [Benchmark(Baseline = true)]
    public string Reflection() => JsonSerializer.Serialize(_dto, JsonSerializerOptions.Web);

    [Benchmark]
    public string SourceGenerated() => JsonSerializer.Serialize(_dto, AppJsonContext.Default.ClaimDto);
}

public class Program { public static void Main() => BenchmarkRunner.Run<SerializationBenchmarks>(); }
```

```bash
dotnet run -c Release      # always Release; BenchmarkDotNet refuses Debug builds
```

The output gives mean time, error, allocated bytes per operation and the ratio to the baseline.

### Load testing with k6 or bombardier

```javascript
// load-test.js (k6)
import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 50,
  duration: '60s',
  thresholds: { http_req_duration: ['p(95)<100'], http_req_failed: ['rate<0.01'] },
};

export default function () {
  const res = http.get('https://localhost:5001/api/claims?page=1&pageSize=20');
  check(res, { 'status 200': (r) => r.status === 200 });
}
```

```bash
k6 run load-test.js
bombardier -c 100 -d 30s https://localhost:5001/api/hospitals
```

Load test a Release build in an environment close to production, with realistic data volumes. A table with 7 claims tells you nothing about one with 7 million.

### dotnet-counters and dotnet-trace

```bash
dotnet tool install -g dotnet-counters
dotnet tool install -g dotnet-trace

dotnet-counters monitor -n ClaimsApi --counters System.Runtime,Microsoft.AspNetCore.Hosting,Microsoft.AspNetCore.Server.Kestrel
dotnet-trace collect -n ClaimsApi --profile cpu-sampling --duration 00:00:30
```

Key counters: CPU usage, GC heap size and gen 2 collections, thread pool queue length and thread count, exception count, requests per second, current requests. A growing thread pool queue with low CPU usually means blocking calls (section 7).

## 2. EF Core Query Performance

Database access is where most API time goes. The EF Core and Indexes pages cover details; here is the performance checklist.

**Project to DTOs instead of loading entities**

```csharp
// Slow: loads full entities with all columns, tracks them, then maps in memory
var claims = await db.Claims.Include(c => c.Policy).ThenInclude(p => p!.Patient)
                            .Include(c => c.Hospital).ToListAsync(ct);

// Fast: SELECT only the needed columns, no tracking needed
var claims = await db.Claims
    .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
        c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
    .ToListAsync(ct);
```

**`AsNoTracking` for read-only queries** that return entities: no change-tracker snapshot, less memory and CPU. You can set it as the default with `UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking)` and opt into tracking for updates.

**Avoid N+1 queries**

```csharp
// N+1: one query for claims, then one per claim for its hospital (lazy loading or a loop)
foreach (var claim in await db.Claims.ToListAsync(ct))
{
    var hospital = await db.Hospitals.FindAsync([claim.HospitalId], ct);   // runs N times
}

// One query: projection (or Include)
var rows = await db.Claims.Select(c => new { c.ClaimId, Hospital = c.Hospital!.Name }).ToListAsync(ct);
```

Spot N+1 by logging SQL (`LogTo` or `Microsoft.EntityFrameworkCore.Database.Command` at Information) or by counting EF spans in a trace.

**Always paginate lists**

```csharp
var page = await db.Claims.AsNoTracking()
    .OrderBy(c => c.ClaimId)                       // stable order is required
    .Skip((pageNumber - 1) * pageSize).Take(pageSize)
    .Select(...).ToListAsync(ct);

// Keyset (seek) pagination: faster for deep pages
var next = await db.Claims.AsNoTracking()
    .Where(c => c.ClaimId > lastSeenId).OrderBy(c => c.ClaimId).Take(pageSize)
    .Select(...).ToListAsync(ct);
```

Cap `pageSize` (for example at 100) so a client cannot request a million rows.

**Indexes match your filters.** If the API filters by `Status` and `HospitalId`, the table needs an index on those columns (see the SQL Indexes page):

```csharp
modelBuilder.Entity<Claim>().HasIndex(c => new { c.HospitalId, c.Status });
```

**Other EF Core tips**

| Tip | Why |
| --- | --- |
| `ExecuteUpdateAsync` / `ExecuteDeleteAsync` for bulk changes | One SQL statement instead of loading and saving each row |
| `AsSplitQuery()` for multiple collection `Include`s | Avoids cartesian explosion |
| `AddDbContextPool<ClaimsDbContext>()` | Reuses context instances; small gain at high RPS |
| Compiled queries (`EF.CompileAsyncQuery`) | Skip query compilation for very hot queries |
| `AnyAsync()` instead of `CountAsync() > 0` | `EXISTS` stops at the first row |
| Avoid client evaluation | Filtering after `ToList()` pulls the whole table |
| Look at the SQL and the execution plan | `ToQueryString()` shows the SQL; check the plan in SSMS |

## 3. Caching

The fastest query is the one you do not run. `GET /api/hospitals` changes rarely and is a good cache candidate; claims change often and need care. Output caching, `IMemoryCache`, `IDistributedCache` and `HybridCache` (GA in .NET 9) are covered on the Caching page.

Rules of thumb: cache reference data and expensive reads, set expirations, invalidate on writes, and never cache per-user data under a shared key.

## 4. Response Compression

Compression shrinks large JSON responses (lists of claims compress 5 to 10 times).

```csharp
using Microsoft.AspNetCore.ResponseCompression;
using System.IO.Compression;

builder.Services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;     // off by default because of BREACH-style attacks
    o.Providers.Add<BrotliCompressionProvider>();
    o.Providers.Add<GzipCompressionProvider>();
    o.MimeTypes = ResponseCompressionDefaults.MimeTypes.Concat(["application/problem+json"]);
});
builder.Services.Configure<BrotliCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);
builder.Services.Configure<GzipCompressionProviderOptions>(o => o.Level = CompressionLevel.Fastest);

var app = builder.Build();
app.UseResponseCompression();    // early, before middleware that writes responses
```

```http
GET /api/claims
Accept-Encoding: br, gzip

HTTP/1.1 200 OK
Content-Encoding: br
Vary: Accept-Encoding
```

**When not to compress in the app:**

- A reverse proxy, CDN, Azure Front Door or IIS already compresses: let it, it is more efficient.
- Small responses (a few hundred bytes): CPU cost with no gain.
- Already compressed content: PDFs, images, zip files (claim documents).
- Responses mixing secrets with attacker-controlled input over HTTPS (BREACH/CRIME risk), for example a page that reflects a query string next to a CSRF token. Typical JSON APIs with bearer tokens in headers are lower risk, but understand why `EnableForHttps` is opt-in.

Use `CompressionLevel.Fastest` for dynamic responses; `Optimal`/`SmallestSize` costs much more CPU for little extra saving.

## 5. Minimizing Allocations

Allocations cost GC time. Only optimise hot paths that profiling shows matter.

### System.Text.Json source generation

The reflection-based serializer inspects types at runtime. The source generator produces serialisation code at compile time: faster startup, fewer allocations, and required for Native AOT.

```csharp
using System.Text.Json.Serialization;

[JsonSourceGenerationOptions(JsonSerializerDefaults.Web)]
[JsonSerializable(typeof(ClaimDto))]
[JsonSerializable(typeof(List<ClaimDto>))]
[JsonSerializable(typeof(CreateClaimRequest))]
[JsonSerializable(typeof(ApproveClaimRequest))]
public partial class AppJsonContext : JsonSerializerContext;

// Program.cs: minimal APIs
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJsonContext.Default));

// Controllers
builder.Services.AddControllers().AddJsonOptions(o =>
    o.JsonSerializerOptions.TypeInfoResolverChain.Insert(0, AppJsonContext.Default));
```

Also: reuse `JsonSerializerOptions` instances (creating one per call is expensive), and serialise directly to the response stream (the framework already does this for results).

### ArrayPool and buffers

```csharp
using System.Buffers;

byte[] buffer = ArrayPool<byte>.Shared.Rent(81920);
try
{
    int read;
    while ((read = await source.ReadAsync(buffer.AsMemory(0, buffer.Length), ct)) > 0)
        await destination.WriteAsync(buffer.AsMemory(0, read), ct);
}
finally
{
    ArrayPool<byte>.Shared.Return(buffer);
}
```

Arrays of 85,000 bytes or more go on the Large Object Heap, which is collected only with gen 2. Renting avoids allocating them repeatedly. `Span<T>`, `stackalloc` and `string.Create` avoid intermediate strings in parsing code.

### LINQ in hot paths (with care)

LINQ allocates enumerators and delegates. In code that runs millions of times per second, a `for` loop can be measurably faster. In normal API code the difference is noise compared to a database call, and LINQ is clearer; recent .NET versions have also optimised many LINQ operators heavily. Change it only when a profiler points at it.

**Other allocation tips**

- `StringBuilder` or interpolated string handlers instead of string concatenation in loops.
- `IAsyncEnumerable<T>` to stream large results instead of buffering a huge `List<T>`.
- Avoid `ToList()` just to call `Count` or `Any`.
- Use `static` lambdas and avoid closures in hot paths.
- Logging: use the `[LoggerMessage]` source generator, or check `IsEnabled`, to avoid formatting and boxing when the level is off.

## 6. Async and the Thread Pool

ASP.NET Core serves requests on thread pool threads. Async I/O releases the thread while waiting for SQL Server, so a few threads can serve thousands of concurrent requests.

**Thread pool starvation** happens when threads block:

```csharp
// Bad: blocks a thread pool thread while the query runs
var claim = db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id).Result;
service.SendEmailAsync(...).Wait();
Thread.Sleep(1000);

// Good
var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
await Task.Delay(1000, ct);
```

Symptoms: latency climbs, CPU stays low, `ThreadPool Queue Length` grows, the thread count rises slowly (the pool injects new threads gradually). Fix the blocking calls; raising `ThreadPool.SetMinThreads` is a temporary workaround.

**Other async rules**

- Async all the way: no `.Result`, `.Wait()` or `GetAwaiter().GetResult()` in request code.
- Pass `CancellationToken` so abandoned requests stop using the database.
- Do not wrap synchronous CPU work in `Task.Run` inside a request; it just moves work to another pool thread.
- Run independent I/O concurrently with `Task.WhenAll`, but not on the same `DbContext` (it is not thread-safe).
- `ValueTask` helps only on very hot paths that usually complete synchronously.

## 7. Kestrel Limits

Kestrel has protective defaults; tune them deliberately.

```csharp
builder.WebHost.ConfigureKestrel(o =>
{
    o.Limits.MaxConcurrentConnections = 10_000;
    o.Limits.MaxConcurrentUpgradedConnections = 1_000;    // WebSockets (SignalR)
    o.Limits.MaxRequestBodySize = 10 * 1024 * 1024;        // 10 MB (default about 28.6 MB / 30,000,000 bytes)
    o.Limits.KeepAliveTimeout = TimeSpan.FromSeconds(120);
    o.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(30);
    o.Limits.MinRequestBodyDataRate = new MinDataRate(bytesPerSecond: 240, gracePeriod: TimeSpan.FromSeconds(5));
    o.Limits.Http2.MaxStreamsPerConnection = 100;
});
```

| Limit | Default | Purpose |
| --- | --- | --- |
| `MaxRequestBodySize` | 30,000,000 bytes | Blocks huge uploads (override per endpoint, see Real-Time & Files) |
| `MaxConcurrentConnections` | Unlimited | Cap total connections |
| `KeepAliveTimeout` | 130 s | Idle connection lifetime |
| `RequestHeadersTimeout` | 30 s | Slowloris protection |
| `MinRequestBodyDataRate` | 240 bytes/s after 5 s | Drops very slow uploads |
| `MaxRequestHeadersTotalSize` | 32 KB | Header size cap |

Behind a reverse proxy, the proxy's limits (timeouts, body size) apply too and are often the real bottleneck.

Concurrency limiting (`AddRateLimiter` with a `ConcurrencyLimiter`) protects the database from overload: better to reject quickly with 429/503 than to queue thousands of slow requests. See the Rate Limiting page.

## 8. Minimal APIs and Native AOT

**Minimal APIs** have less per-request overhead than MVC controllers (no model binding providers, filters pipeline, or action selection machinery) and support `RequestDelegateGenerator` (compile-time generated binding code, enabled for AOT). The difference matters at very high RPS; for typical database-bound APIs both are fast enough.

**Native AOT** (ahead-of-time compilation) compiles the app to native machine code at publish time. No JIT at runtime.

| Benefit | Cost / limitation |
| --- | --- |
| Very fast startup (milliseconds) | No runtime code generation: reflection-heavy code breaks |
| Lower memory use | App is **trimmed**: unused code removed, so dynamically used types can vanish |
| Single small native executable, no .NET runtime needed | Must publish per OS/architecture |
| Good for containers, serverless, scale-to-zero | Longer builds; some libraries not compatible |

```xml
<!-- ClaimsApi.csproj -->
<PropertyGroup>
  <PublishAot>true</PublishAot>
  <InvariantGlobalization>true</InvariantGlobalization>
</PropertyGroup>
```

```bash
dotnet new webapiaot -n ClaimsApi.Aot     # AOT-ready minimal API template (.NET 8+)
dotnet publish -c Release -r linux-x64
```

```csharp
// AOT-friendly Program.cs
var builder = WebApplication.CreateSlimBuilder(args);   // fewer default features, smaller app

builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJsonContext.Default));   // source-generated JSON required

var app = builder.Build();
app.MapGet("/api/hospitals", (HospitalStore store) => store.GetAll());
app.Run();
```

**AOT limitations to know:**

- **MVC controllers are not supported** with Native AOT; use minimal APIs.
- **System.Text.Json** must use source generation (reflection serialisation is disabled).
- **EF Core:** support for Native AOT is limited and experimental (EF Core 9 introduced precompiled queries as an experimental step). For AOT APIs, Dapper with its AOT source generator or raw ADO.NET is the safer choice today. Check the current EF Core docs before committing.
- Reflection-based libraries (AutoMapper, some DI scanning, some validation libraries) may fail. Build warnings (`IL2026`, `IL3050`) flag code that is not trim/AOT safe; treat them as errors.
- SignalR has partial AOT support; check per feature.

**ReadyToRun** is a middle ground: pre-compiles IL to native code to improve startup while keeping the JIT and full compatibility (see the Deployment page).

## 9. HTTP/2 and HTTP/3

| | HTTP/1.1 | HTTP/2 | HTTP/3 |
| --- | --- | --- | --- |
| Transport | TCP | TCP (TLS in practice) | QUIC over UDP |
| Multiplexing | No (one request per connection at a time) | Yes, many streams per connection | Yes, without TCP head-of-line blocking |
| Header compression | No | HPACK | QPACK |
| Kestrel | Default | Default with HTTPS (`Http1AndHttp2`) | Opt-in; needs TLS and a platform QUIC library (msquic) |

```csharp
builder.WebHost.ConfigureKestrel(o =>
    o.ListenAnyIP(5001, listen =>
    {
        listen.Protocols = HttpProtocols.Http1AndHttp2AndHttp3;
        listen.UseHttps();
    }));
```

HTTP/2 helps browsers and clients that issue many parallel requests and is required for gRPC. HTTP/3 helps on lossy mobile networks. In many deployments the reverse proxy or load balancer terminates HTTP/2/3 and talks HTTP/1.1 to Kestrel, so configure it there.

## 10. Performance Checklist

| Area | Check |
| --- | --- |
| Measure | Load test with targets on p95/p99; profile before optimising |
| Database | Projections to DTOs, `AsNoTracking`, no N+1, pagination with a max page size, indexes on filter columns, bulk `ExecuteUpdate` |
| Caching | Reference data cached (hospitals); invalidation on writes |
| Async | No `.Result`/`.Wait()`; `CancellationToken` passed everywhere |
| HTTP clients | `IHttpClientFactory`, timeouts and resilience (see the HttpClientFactory page) |
| Payload | Compression where no proxy does it; no over-fetching fields; streaming for large results |
| Serialisation | Source-generated JSON contexts on hot endpoints |
| Allocations | Pooled buffers for streams; `[LoggerMessage]` logging |
| Server | Kestrel limits set; rate/concurrency limits protect the database |
| Build | Release configuration, ReadyToRun or AOT where startup matters, Server GC (default for ASP.NET Core) |
| Monitor | OpenTelemetry metrics and alerts on latency and error rate |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Measure before optimising; judge by p95/p99 under realistic load and data.
- Most API latency is database and network: fix queries (projection, AsNoTracking, N+1, pagination, indexes) first.
- Cache reference data; see the Caching page for HybridCache and output caching.
- Compress large responses unless a proxy already does; skip tiny and already-compressed content; understand the BREACH reason for `EnableForHttps`.
- Source-generated JSON reduces allocations and is required for AOT.
- Blocking on async code starves the thread pool: low CPU, rising latency.
- Kestrel limits protect the server; body size defaults to about 30 MB.
- Native AOT gives fast startup and small memory, but no MVC controllers, limited EF Core support, and no unsafe reflection.
- HTTP/2 is on by default with HTTPS; HTTP/3 is opt-in.

**Cheat sheet**

```csharp
// EF Core reads
await db.Claims.AsNoTracking().Where(c => c.HospitalId == h)
    .OrderBy(c => c.ClaimId).Skip(skip).Take(take)
    .Select(c => new ClaimDto(/* columns */)).ToListAsync(ct);
await db.Claims.Where(c => c.Status == ClaimStatus.Approved)
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled), ct);

// Compression
builder.Services.AddResponseCompression(o => { o.EnableForHttps = true; });
app.UseResponseCompression();

// Source-generated JSON
[JsonSerializable(typeof(List<ClaimDto>))] public partial class AppJsonContext : JsonSerializerContext;
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.TypeInfoResolverChain.Insert(0, AppJsonContext.Default));

// Pooled buffer
var buf = ArrayPool<byte>.Shared.Rent(81920); try { /* use */ } finally { ArrayPool<byte>.Shared.Return(buf); }

// Kestrel
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 10 * 1024 * 1024);

// AOT: <PublishAot>true</PublishAot>, WebApplication.CreateSlimBuilder(args), minimal APIs only
// Tools: dotnet-counters monitor -n ClaimsApi | dotnet-trace collect -n ClaimsApi | k6 run load.js
```

**Checklist**

- [ ] Write a BenchmarkDotNet benchmark with `[MemoryDiagnoser]` and run it in Release
- [ ] Load test `GET /api/claims` with k6 and read p95 and error rate
- [ ] Watch thread pool and GC counters with `dotnet-counters` during a load test
- [ ] Rewrite an `Include`-heavy query as a projection with `AsNoTracking`
- [ ] Find and fix an N+1 using SQL logging
- [ ] Add keyset pagination and a max page size
- [ ] Enable Brotli/Gzip compression and explain when not to
- [ ] Add a source-generated `JsonSerializerContext`
- [ ] Explain Native AOT benefits and why EF Core and controllers are a problem

**Interview questions (short answers)**

1. **How do you start investigating a slow API?** Reproduce and measure: check traces for the slow span (usually SQL or an external call), then counters and a profiler if it is CPU.
2. **Why percentiles over averages?** Averages hide tail latency; p95/p99 show what the slowest users experience.
3. **What is BenchmarkDotNet for?** Reliable micro-benchmarks of methods, including allocations, with warm-up and statistics.
4. **Top EF Core performance fixes?** Project to DTOs, AsNoTracking, avoid N+1, paginate, index filter columns, bulk ExecuteUpdate/Delete.
5. **What is thread pool starvation?** All pool threads blocked (often by `.Result`/`.Wait()`), so new requests queue; latency rises while CPU stays low.
6. **Why is `EnableForHttps` false by default?** Compressing secrets alongside attacker-controlled data over TLS enables BREACH/CRIME attacks.
7. **When should you not compress responses?** Small payloads, already compressed files, or when a proxy/CDN compresses.
8. **Benefit of System.Text.Json source generation?** No runtime reflection: faster startup, fewer allocations, trimming and AOT compatible.
9. **What is `ArrayPool<T>`?** A shared pool of reusable arrays that avoids repeated large allocations and LOH pressure.
10. **What is Native AOT?** Publishing as native code with no JIT: fast startup and small memory, but trimmed and reflection-limited.
11. **Can you use controllers and EF Core with Native AOT?** Controllers are not supported; EF Core AOT support is limited/experimental, so prefer minimal APIs with Dapper or ADO.NET.
12. **ReadyToRun vs Native AOT?** ReadyToRun precompiles but keeps the JIT and full compatibility; AOT removes the JIT entirely.
13. **Default Kestrel max request body size?** About 30 MB (30,000,000 bytes).
14. **What does HTTP/2 add?** Multiplexed streams over one connection and header compression; HTTP/3 does this over QUIC without TCP head-of-line blocking.
15. **Offset vs keyset pagination?** Offset (`Skip/Take`) slows down for deep pages; keyset (`WHERE Id > last`) uses the index and stays fast.
