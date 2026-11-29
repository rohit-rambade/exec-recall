# Health Checks & Observability

How to know whether ClaimsApi is alive, ready and behaving well in production: health check endpoints (liveness vs readiness, SQL Server and custom checks, JSON output), the three pillars of observability, OpenTelemetry for traces, metrics and logs, custom metrics and spans, .NET Aspire for local orchestration and a dashboard, and Application Insights.

## 1. Why Health Checks and Observability

- **Health checks** answer a yes/no question for machines: "should a load balancer send traffic here?" and "should the orchestrator restart this container?"
- **Observability** answers open questions for humans: "why did approvals get slow at 10:15?", "which hospital's claims fail most?", "which SQL query caused this 500?"

Monitoring tells you *that* something is wrong; observability lets you find out *why* without shipping new code.

## 2. Basic Health Checks

Health checks are built in (`Microsoft.Extensions.Diagnostics.HealthChecks`, included in the shared framework).

```csharp
builder.Services.AddHealthChecks();

var app = builder.Build();
app.MapHealthChecks("/health");
```

```http
GET /health

HTTP/1.1 200 OK
Content-Type: text/plain

Healthy
```

| Status | HTTP code (default) | Meaning |
| --- | --- | --- |
| `Healthy` | 200 | Everything OK |
| `Degraded` | 200 | Working but impaired (slow dependency, cache down) |
| `Unhealthy` | 503 | Do not route traffic here |

Health endpoints are usually anonymous and excluded from rate limiting, but they should not leak details publicly (section 6).

## 3. Liveness vs Readiness

| Probe | Question | Should check | Failure action |
| --- | --- | --- | --- |
| **Liveness** (`/health/live`) | Is the process alive and not deadlocked? | Nothing external; just "the app responds" | Orchestrator **restarts** the container |
| **Readiness** (`/health/ready`) | Can it serve requests now? | Database, required downstream services | Load balancer **stops sending traffic** until ready |
| **Startup** (Kubernetes) | Has it finished starting (migrations, warm-up)? | Startup work done | Delays liveness checks until started |

**Never put the database in the liveness check.** If SQL Server has a blip, every instance would be restarted at once, making the outage worse. Database belongs in readiness.

Use **tags** to split checks between endpoints:

```csharp
builder.Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddDbContextCheck<ClaimsDbContext>("database", tags: ["ready"]);

app.MapHealthChecks("/health/live", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("live")
});

app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = check => check.Tags.Contains("ready")
});
```

A common simpler pattern: liveness with `Predicate = _ => false` (runs no checks, returns 200 if the app can respond) and readiness running everything.

## 4. Checking SQL Server

**Option A: DbContext check** (package `Microsoft.Extensions.Diagnostics.HealthChecks.EntityFrameworkCore`). It calls `Database.CanConnectAsync()` on `ClaimsDbContext`:

```csharp
builder.Services.AddHealthChecks()
    .AddDbContextCheck<ClaimsDbContext>("database", tags: ["ready"]);
```

**Option B: SQL Server check** (community package `AspNetCore.HealthChecks.SqlServer` from the Xabaril "AspNetCore.Diagnostics.HealthChecks" project). It opens a connection and runs a query (`SELECT 1` by default):

```csharp
builder.Services.AddHealthChecks()
    .AddSqlServer(
        connectionString: builder.Configuration.GetConnectionString("ClaimsDb")!,
        name: "sqlserver",
        failureStatus: HealthStatus.Unhealthy,
        tags: ["ready"],
        timeout: TimeSpan.FromSeconds(3));
```

The same project provides checks for Redis, Azure Blob Storage, Service Bus, URIs and more. Always set a **timeout**: a health check that hangs is worse than one that fails.

## 5. Custom Health Checks

Implement `IHealthCheck`. Example: report Degraded if too many claims are stuck in Pending (a sign the approval worker has stopped).

```csharp
using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace ClaimsApi.Services;

public class PendingBacklogHealthCheck(ClaimsDbContext db, TimeProvider time) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken ct = default)
    {
        var cutoff = DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime.AddDays(-30));

        int stale = await db.Claims.CountAsync(
            c => c.Status == ClaimStatus.Pending && c.ClaimDate < cutoff, ct);

        var data = new Dictionary<string, object> { ["stalePendingClaims"] = stale };

        return stale switch
        {
            0      => HealthCheckResult.Healthy("No stale pending claims.", data),
            < 100  => HealthCheckResult.Degraded($"{stale} claims pending for over 30 days.", data: data),
            _      => HealthCheckResult.Unhealthy($"{stale} claims pending for over 30 days.", data: data)
        };
    }
}

// Registration (scoped dependencies are resolved per check run)
builder.Services.AddHealthChecks()
    .AddCheck<PendingBacklogHealthCheck>("pending-backlog", failureStatus: HealthStatus.Degraded, tags: ["ready"]);
```

Business checks like this are better as metrics and alerts (section 8) than as readiness checks; a backlog is not a reason to take an instance out of the load balancer. Use them carefully.

**Publishing:** `IHealthCheckPublisher` runs checks periodically in the background and pushes results somewhere (logs, a monitoring system).

## 6. Health Check Response Writer

The default response is plain text. For dashboards, return JSON with each check's status.

```csharp
using System.Text.Json;

app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = c => c.Tags.Contains("ready"),
    ResponseWriter = WriteJsonAsync
});

static Task WriteJsonAsync(HttpContext context, HealthReport report)
{
    context.Response.ContentType = "application/json";
    var body = new
    {
        status = report.Status.ToString(),
        totalDurationMs = report.TotalDuration.TotalMilliseconds,
        checks = report.Entries.Select(e => new
        {
            name = e.Key,
            status = e.Value.Status.ToString(),
            durationMs = e.Value.Duration.TotalMilliseconds,
            description = e.Value.Description
        })
    };
    return context.Response.WriteAsync(JsonSerializer.Serialize(body, JsonSerializerOptions.Web));
}
```

```http
GET /health/ready

HTTP/1.1 503 Service Unavailable
Content-Type: application/json

{"status":"Unhealthy","totalDurationMs":3004.2,"checks":[{"name":"database","status":"Unhealthy","durationMs":3001.7,"description":null}]}
```

The Xabaril package `AspNetCore.HealthChecks.UI.Client` provides a ready-made `UIResponseWriter.WriteHealthCheckUIResponse`.

**Securing details:** keep `/health/live` and `/health/ready` minimal for load balancers, and put detailed output on a separate endpoint protected with `.RequireAuthorization("AdminOnly")` or `.RequireHost("*:8081")` (an internal port). Exception messages can reveal server names and connection details.

```csharp
app.MapHealthChecks("/health/details", new() { ResponseWriter = WriteJsonAsync })
   .RequireAuthorization(p => p.RequireRole("Admin"));
```

## 7. The Three Pillars of Observability

| Pillar | What | Example in ClaimsApi | .NET API |
| --- | --- | --- | --- |
| **Logs** | Timestamped events with context | "Claim 1002 approved for 100000 by officer@x" | `ILogger<T>` |
| **Metrics** | Numeric aggregates over time | Requests/sec, p95 latency, claims created per minute, approval amount distribution | `System.Diagnostics.Metrics` (`Meter`) |
| **Traces** | The path of one request across components, as timed spans | `POST /approve` -> EF query 12 ms -> `SaveChanges` 8 ms -> HTTP call to notification service 40 ms | `System.Diagnostics.Activity` / `ActivitySource` |

They connect through **correlation**: every log written during a request carries the `TraceId` and `SpanId`, so from a slow trace you jump to its logs, and from an error log to its trace. The W3C `traceparent` header carries the trace context across services; ASP.NET Core and `HttpClient` propagate it automatically.

Metrics are cheap to keep for a long time and good for alerts; logs and traces are detailed but costly at volume, so traces are often sampled.

## 8. OpenTelemetry Setup

**OpenTelemetry (OTel)** is the vendor-neutral standard for collecting telemetry. .NET's built-in APIs (`ILogger`, `Meter`, `ActivitySource`) are the instrumentation; the OpenTelemetry SDK collects it and exports it over **OTLP** to any backend (Aspire dashboard, Jaeger, Prometheus, Grafana, Azure Monitor, Datadog, Honeycomb...).

```bash
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.EntityFrameworkCore   # may be prerelease
dotnet add package OpenTelemetry.Instrumentation.Runtime
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
```

```csharp
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService(serviceName: "ClaimsApi", serviceVersion: "1.4.0"))
    .WithTracing(tracing => tracing
        .AddAspNetCoreInstrumentation()          // incoming HTTP requests
        .AddHttpClientInstrumentation()          // outgoing HttpClient calls
        .AddEntityFrameworkCoreInstrumentation() // EF Core commands (SQL text optional)
        .AddSource(ClaimsTelemetry.ActivitySourceName))   // our custom spans
    .WithMetrics(metrics => metrics
        .AddAspNetCoreInstrumentation()          // http.server.request.duration etc.
        .AddHttpClientInstrumentation()
        .AddRuntimeInstrumentation()             // GC, thread pool, exceptions
        .AddMeter(ClaimsTelemetry.MeterName))    // our custom metrics
    .WithLogging()                               // export ILogger logs via OTel
    .UseOtlpExporter();                          // one OTLP exporter for all three signals
```

The OTLP endpoint comes from configuration, so code is the same in every environment:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4317
OTEL_SERVICE_NAME=ClaimsApi
OTEL_RESOURCE_ATTRIBUTES=deployment.environment=production
```

**Notes:**

- ASP.NET Core 8+ emits built-in metrics such as `http.server.request.duration` and `kestrel.active_connections` through the `Microsoft.AspNetCore.Hosting` and `Microsoft.AspNetCore.Server.Kestrel` meters.
- Filter noise: `AddAspNetCoreInstrumentation(o => o.Filter = ctx => !ctx.Request.Path.StartsWithSegments("/health"))`.
- Sampling: `tracing.SetSampler(new TraceIdRatioBasedSampler(0.1))` keeps 10% of traces; tail-based sampling (keep all errors and slow requests) is usually done in an OpenTelemetry Collector.
- An **OpenTelemetry Collector** between apps and backends batches, filters, samples and routes telemetry, so changing vendors does not require code changes.
- Check package versions: some instrumentation packages (EF Core in particular) have been prerelease for a long time.

## 9. Custom Metrics with System.Diagnostics.Metrics

Create meters through `IMeterFactory` (.NET 8+) so they work well with DI and testing.

```csharp
using System.Diagnostics;
using System.Diagnostics.Metrics;

namespace ClaimsApi.Services;

public sealed class ClaimsTelemetry
{
    public const string MeterName = "ClaimsApi";
    public const string ActivitySourceName = "ClaimsApi";

    public static readonly ActivitySource ActivitySource = new(ActivitySourceName);

    private readonly Counter<long> _claimsCreated;
    private readonly Histogram<double> _approvedAmount;

    public ClaimsTelemetry(IMeterFactory meterFactory)
    {
        var meter = meterFactory.Create(MeterName);

        _claimsCreated = meter.CreateCounter<long>(
            "claims_created", unit: "{claim}", description: "Number of claims created");

        _approvedAmount = meter.CreateHistogram<double>(
            "claim_approval_amount", unit: "INR", description: "Approved amount per claim");
    }

    public void ClaimCreated(string hospital) =>
        _claimsCreated.Add(1, new KeyValuePair<string, object?>("hospital", hospital));

    public void ClaimApproved(decimal amount, string hospital) =>
        _approvedAmount.Record((double)amount, new KeyValuePair<string, object?>("hospital", hospital));
}

// Program.cs
builder.Services.AddSingleton<ClaimsTelemetry>();
```

```csharp
public class ClaimService(ClaimsDbContext db, ClaimsTelemetry telemetry, ILogger<ClaimService> logger) : IClaimService
{
    public async Task<ClaimDto?> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct)
    {
        // ... load, validate, update, SaveChanges ...
        telemetry.ClaimApproved(req.ApprovedAmount, claim.Hospital!.Name);
        logger.LogInformation("Claim {ClaimId} approved for {ApprovedAmount}", id, req.ApprovedAmount);
        return dto;
    }
}
```

| Instrument | Use | Example |
| --- | --- | --- |
| `Counter<T>` | Only goes up | `claims_created`, `claims_rejected` |
| `UpDownCounter<T>` | Goes up and down | Active SignalR connections, queue length |
| `Histogram<T>` | Distribution (percentiles) | Approval amount, processing time |
| `ObservableGauge<T>` | Value read on demand by a callback | Pending claims count, cache size |
| `Gauge<T>` (.NET 9+) | Record current value directly | Last batch size |

**Tag cardinality:** tags like `hospital` (4 values) are fine; tags like `claimId` or `userId` create a time series per value and can overwhelm a metrics backend. Put high-cardinality values in traces and logs, not metric tags.

**See it locally:** `dotnet-counters monitor -n ClaimsApi --counters ClaimsApi,Microsoft.AspNetCore.Hosting`.

## 10. Custom Traces with ActivitySource

.NET uses `Activity` for spans. ASP.NET Core and EF Core create spans automatically; add your own around meaningful business steps.

```csharp
public async Task<ClaimDto?> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct)
{
    using var activity = ClaimsTelemetry.ActivitySource.StartActivity("ApproveClaim");
    activity?.SetTag("claim.id", id);
    activity?.SetTag("claim.approved_amount", req.ApprovedAmount);

    var claim = await db.Claims.Include(c => c.Hospital).FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null)
    {
        activity?.SetStatus(ActivityStatusCode.Error, "Claim not found");
        return null;
    }

    activity?.SetTag("claim.hospital", claim.Hospital!.Name);

    try
    {
        // rules, update, SaveChanges
    }
    catch (Exception ex)
    {
        activity?.SetStatus(ActivityStatusCode.Error, ex.Message);
        activity?.AddException(ex);   // .NET 9+; earlier: record an "exception" event manually
        throw;
    }

    activity?.AddEvent(new ActivityEvent("claim.approved"));
    // ...
}
```

- `StartActivity` returns `null` when nobody is listening (no OTel registered or the trace is not sampled), hence `activity?.`. This makes tracing almost free when disabled.
- The source name must be registered with `.AddSource("ClaimsApi")` or the spans are dropped.
- The span automatically becomes a child of the current request span.
- Follow OpenTelemetry semantic conventions for names (`http.request.method`, `db.system`) and use your own namespace (`claim.*`) for business tags.

The resulting trace:

```text
POST /api/claims/1002/approve            85 ms
  ApproveClaim                           70 ms
    SELECT ... FROM Claims (EF Core)     12 ms
    UPDATE Claims (EF Core)               8 ms
    POST notification-service/notify     40 ms
```

## 11. .NET Aspire Basics

**.NET Aspire** (in later releases branded simply "Aspire") is an opinionated stack for building and running distributed .NET apps locally and deploying them. Three parts matter for an API developer:

| Part | What it is |
| --- | --- |
| **AppHost** project | C# code describing your app's resources (projects, SQL Server, Redis) and how they connect. Running it starts everything |
| **ServiceDefaults** project | Shared extension method `AddServiceDefaults()` that configures OpenTelemetry, health checks (`/health`, `/alive`), service discovery and `HttpClient` resilience |
| **Dashboard** | Local web UI showing resources, console logs, structured logs, traces and metrics via OTLP |

```bash
dotnet new aspire-apphost -n ClaimsApi.AppHost
dotnet new aspire-servicedefaults -n ClaimsApi.ServiceDefaults
```

```csharp
// ClaimsApi.AppHost/AppHost.cs (Program.cs in older templates)
var builder = DistributedApplication.CreateBuilder(args);

var sql = builder.AddSqlServer("sql")
                 .WithDataVolume();                 // persist data between runs
var claimsDb = sql.AddDatabase("ClaimsDb");         // name matches the connection string

builder.AddProject<Projects.ClaimsApi>("claimsapi")
       .WithReference(claimsDb)                     // injects ConnectionStrings__ClaimsDb
       .WaitFor(claimsDb);

builder.Build().Run();
```

```csharp
// ClaimsApi/Program.cs
builder.AddServiceDefaults();      // OTel, health checks, service discovery, resilience

// ...
app.MapDefaultEndpoints();         // /health and /alive (development only by default)
```

Running the AppHost starts a SQL Server container, starts ClaimsApi with the connection string injected, and opens the dashboard where you can click a slow request and see its EF Core spans and logs. Aspire is evolving quickly (versioning, CLI and templates changed across releases), so check the current docs for exact package names.

## 12. Application Insights

**Azure Application Insights** (part of Azure Monitor) is a hosted APM backend: request rates, failures, dependency calls, live metrics, distributed tracing, availability tests and alerts.

The current recommended way is the **Azure Monitor OpenTelemetry Distro**, which keeps your code on OpenTelemetry:

```bash
dotnet add package Azure.Monitor.OpenTelemetry.AspNetCore
```

```csharp
builder.Services.AddOpenTelemetry()
    .UseAzureMonitor()             // reads APPLICATIONINSIGHTS_CONNECTION_STRING
    .WithTracing(t => t.AddSource(ClaimsTelemetry.ActivitySourceName))
    .WithMetrics(m => m.AddMeter(ClaimsTelemetry.MeterName));
```

The older `Microsoft.ApplicationInsights.AspNetCore` SDK (`AddApplicationInsightsTelemetry()`) still exists in many codebases. Watch costs: high log volume and unsampled traces are the usual source of a surprising bill.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `AddHealthChecks()` + `MapHealthChecks()`; Healthy/Degraded return 200, Unhealthy 503.
- Liveness checks the process only (failure = restart); readiness checks dependencies like SQL Server (failure = stop routing). Never put the database in liveness.
- Use tags and `Predicate` to split checks across endpoints; always set timeouts.
- SQL Server: `AddDbContextCheck<ClaimsDbContext>()` or `AddSqlServer(...)` from AspNetCore.HealthChecks.SqlServer.
- Do not expose detailed health output publicly.
- Logs, metrics and traces are correlated by TraceId; W3C `traceparent` propagates context across services.
- OpenTelemetry: `AddOpenTelemetry().WithTracing().WithMetrics().WithLogging().UseOtlpExporter()`; register custom sources/meters with `AddSource`/`AddMeter`.
- Custom metrics: `IMeterFactory`, `Counter`, `Histogram`; keep tag cardinality low.
- Custom spans: `ActivitySource.StartActivity`, null when not sampled.
- Aspire: AppHost orchestrates, ServiceDefaults wires telemetry and health, the dashboard shows it all locally.

**Cheat sheet**

```csharp
builder.Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddDbContextCheck<ClaimsDbContext>("database", tags: ["ready"])
    .AddCheck<PendingBacklogHealthCheck>("pending-backlog", tags: ["ready"]);

app.MapHealthChecks("/health/live",  new() { Predicate = c => c.Tags.Contains("live") });
app.MapHealthChecks("/health/ready", new() { Predicate = c => c.Tags.Contains("ready") });

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("ClaimsApi"))
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation()
                       .AddEntityFrameworkCoreInstrumentation().AddSource("ClaimsApi"))
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddRuntimeInstrumentation().AddMeter("ClaimsApi"))
    .WithLogging()
    .UseOtlpExporter();

var meter = meterFactory.Create("ClaimsApi");
var created = meter.CreateCounter<long>("claims_created");
created.Add(1, new KeyValuePair<string, object?>("hospital", "City Care"));

using var activity = new ActivitySource("ClaimsApi").StartActivity("ApproveClaim");
activity?.SetTag("claim.id", 1002);
```

**Checklist**

- [ ] Add separate liveness and readiness endpoints using tags
- [ ] Add a SQL Server or DbContext check with a timeout to readiness only
- [ ] Write a custom `IHealthCheck` returning Healthy/Degraded/Unhealthy with data
- [ ] Return JSON from a health endpoint and protect a detailed one
- [ ] Explain logs vs metrics vs traces and how TraceId correlates them
- [ ] Configure OpenTelemetry with ASP.NET Core, HttpClient and EF Core instrumentation and OTLP
- [ ] Add a `claims_created` counter and an approval amount histogram
- [ ] Add a custom span around claim approval with tags and error status
- [ ] Run ClaimsApi through an Aspire AppHost and view a trace in the dashboard

**Interview questions (short answers)**

1. **Liveness vs readiness?** Liveness: is the process alive (failure restarts it). Readiness: can it serve traffic now (failure removes it from the load balancer).
2. **Why not check the database in liveness?** A database outage would restart every instance, which cannot fix the database and adds load and downtime.
3. **What status codes do health checks return?** 200 for Healthy and Degraded, 503 for Unhealthy by default (configurable via `ResultStatusCodes`).
4. **How do you write a custom health check?** Implement `IHealthCheck.CheckHealthAsync` and register with `AddCheck<T>()`.
5. **What are the three pillars of observability?** Logs (events), metrics (aggregated numbers), traces (the timed path of a request across components).
6. **What is OpenTelemetry?** A vendor-neutral standard and SDK for collecting traces, metrics and logs and exporting them (usually over OTLP) to any backend.
7. **What is OTLP?** The OpenTelemetry Protocol for sending telemetry (gRPC or HTTP) to collectors and backends.
8. **What is a span?** One timed operation in a trace with a name, start/end time, tags, events and a parent; in .NET it is an `Activity`.
9. **How is trace context passed between services?** The W3C `traceparent` header, added and read automatically by HttpClient and ASP.NET Core.
10. **Counter vs histogram?** Counter sums increasing values (claims created); histogram records a distribution for percentiles (latency, amounts).
11. **What is metric cardinality and why does it matter?** The number of unique tag combinations; high-cardinality tags (user id) explode storage and cost.
12. **Why does `StartActivity` sometimes return null?** No listener is registered for that source or the trace is not sampled.
13. **What does Aspire ServiceDefaults add?** OpenTelemetry, default health endpoints, service discovery and standard HttpClient resilience.
14. **What is an OpenTelemetry Collector for?** A separate process that receives, batches, filters, samples and forwards telemetry so apps stay vendor-neutral.
15. **How do you send telemetry to Application Insights today?** Use the Azure Monitor OpenTelemetry Distro (`UseAzureMonitor()`) with the connection string in configuration.
