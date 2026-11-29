# Logging

How ClaimsApi records what it is doing: `ILogger<T>`, log levels and categories, configuration in `appsettings.json`, structured logging with message templates, the `LoggerMessage` source generator, scopes, built-in providers, Serilog (console, file, Seq), request logging, correlation IDs, and what must never be logged.

## 1. ILogger&lt;T&gt; Basics

ASP.NET Core ships with `Microsoft.Extensions.Logging`. The host registers logging automatically, so any class can ask for an `ILogger<T>` through DI.

```csharp
namespace ClaimsApi.Services;

public sealed class ClaimService(ClaimsDbContext db, ILogger<ClaimService> logger) : IClaimService
{
    public async Task<ClaimDto> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct)
    {
        logger.LogInformation("Approving claim {ClaimId} for {ApprovedAmount}", id, request.ApprovedAmount);

        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null)
        {
            logger.LogWarning("Claim {ClaimId} not found during approval", id);
            throw new NotFoundException($"Claim {id} was not found.");
        }

        // ... rules, save
        logger.LogInformation("Claim {ClaimId} approved; status {OldStatus} -> {NewStatus}",
            id, ClaimStatus.Pending, ClaimStatus.Approved);
        return claim.ToDto();
    }
}
```

The pieces:

| Concept | Meaning |
| --- | --- |
| `ILogger<T>` | A logger whose **category** is the full type name of `T` (`ClaimsApi.Services.ClaimService`) |
| `ILoggerFactory` | Creates loggers with any category name: `factory.CreateLogger("ClaimsApi.Audit")` |
| Provider | Where logs go (console, debug, EventSource, Serilog, Application Insights...) |
| Log level | Severity of each entry; filtered per category and provider |
| Message template | A string with named placeholders, rendered **and** stored as properties |

In `Program.cs` before DI is available, use `app.Logger` (category is the application name):

```csharp
app.Logger.LogInformation("ClaimsApi starting in {Environment}", app.Environment.EnvironmentName);
```

## 2. Log Levels and When to Use Each

| Level | Value | Use for | ClaimsApi example |
| --- | --- | --- | --- |
| `Trace` | 0 | Very detailed, possibly sensitive diagnostic data. Off in production | Raw values while debugging a calculation |
| `Debug` | 1 | Developer diagnostics, useful while investigating | "Built claim query with 3 filters" |
| `Information` | 2 | Normal flow and business events worth keeping | "Claim 1002 approved" |
| `Warning` | 3 | Unexpected but handled; something may need attention | Claim not found, retry happened, slow query |
| `Error` | 4 | The current operation failed | Unhandled exception, DB save failed |
| `Critical` | 5 | The whole app or a key dependency is down | Cannot connect to the database at startup |
| `None` | 6 | Used only in configuration, to turn a category off | `"Microsoft.EntityFrameworkCore": "None"` |

A configured minimum level shows that level **and everything above it**. `Information` shows Information, Warning, Error and Critical.

## 3. Categories and Configuration in appsettings

Filtering is by **category prefix**: the most specific matching entry wins.

```json
// appsettings.json
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning",
      "Microsoft.EntityFrameworkCore.Database.Command": "Warning",
      "ClaimsApi": "Information"
    },
    "Console": {
      "FormatterName": "json",
      "LogLevel": { "Default": "Information" }
    }
  }
}
```

```json
// appsettings.Development.json
{
  "Logging": {
    "LogLevel": {
      "Default": "Debug",
      "Microsoft.AspNetCore": "Warning",
      "Microsoft.EntityFrameworkCore.Database.Command": "Information"
    }
  }
}
```

- `Logging:LogLevel` applies to all providers; `Logging:Console:LogLevel` overrides for the console provider only.
- Setting `Microsoft.EntityFrameworkCore.Database.Command` to `Information` logs every SQL statement EF Core executes: great in Development, noisy and potentially sensitive in production.
- Configuration can be changed per environment, by environment variables (`Logging__LogLevel__Default=Warning`) or at runtime if the config source reloads.

**Configuring in code**

```csharp
builder.Logging.ClearProviders();
builder.Logging.AddConsole();
builder.Logging.AddDebug();
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore", LogLevel.Warning);
builder.Logging.SetMinimumLevel(LogLevel.Information);
```

## 4. Message Templates and Structured Logging

A message template is **not** string formatting. Placeholders are named; values are stored as separate properties alongside the rendered text.

```csharp
// Good: structured
logger.LogInformation("Claim {ClaimId} created for policy {PolicyId} with amount {Amount}",
    claim.ClaimId, claim.PolicyId, claim.Amount);

// Bad: string interpolation
logger.LogInformation($"Claim {claim.ClaimId} created for policy {claim.PolicyId} with amount {claim.Amount}");
```

What a structured sink (Seq, Elasticsearch, Application Insights) receives for the good version:

```json
{
  "@t": "2025-11-05T10:15:22.481Z",
  "@mt": "Claim {ClaimId} created for policy {PolicyId} with amount {Amount}",
  "@l": "Information",
  "ClaimId": 1008,
  "PolicyId": 4,
  "Amount": 15000,
  "SourceContext": "ClaimsApi.Services.ClaimService"
}
```

**Why not interpolation?**

| | Template | Interpolation |
| --- | --- | --- |
| Queryable properties (`ClaimId = 1008`) | Yes | No, just text |
| Grouping by message type | Yes (same template) | No (every message is unique) |
| Cost when the level is disabled | Arguments boxed but string not built | String always built |
| Analyzer warning | None | CA2254 ("template should be a static expression") |

Rules: placeholders are matched **by position**, not by name; use PascalCase names; keep names consistent (`ClaimId` everywhere) so you can search across the app. Pass exceptions as the **first** argument: `logger.LogError(ex, "Saving claim {ClaimId} failed", id);`

With Serilog, prefix with `@` to destructure an object (`{@Request}`); use carefully because it logs every property.

## 5. High-Performance Logging: the LoggerMessage Source Generator

Each `LogInformation(...)` call parses the template (cached), boxes value-type arguments into an `object[]`, and checks the level at runtime. On hot paths the `[LoggerMessage]` source generator (.NET 6+) produces strongly typed, allocation-free methods.

```csharp
namespace ClaimsApi.Services;

public static partial class ClaimLog
{
    [LoggerMessage(EventId = 1001, Level = LogLevel.Information,
        Message = "Claim {ClaimId} approved for {ApprovedAmount}")]
    public static partial void ClaimApproved(ILogger logger, int claimId, decimal approvedAmount);

    [LoggerMessage(EventId = 1002, Level = LogLevel.Warning,
        Message = "Claim {ClaimId} not found")]
    public static partial void ClaimNotFound(ILogger logger, int claimId);

    [LoggerMessage(EventId = 1003, Level = LogLevel.Error,
        Message = "Failed to save claim {ClaimId}")]
    public static partial void ClaimSaveFailed(ILogger logger, Exception ex, int claimId);
}

// usage
ClaimLog.ClaimApproved(logger, id, request.ApprovedAmount);
```

An instance-method style also works in a `partial` class with a logger field or primary constructor parameter:

```csharp
public sealed partial class ClaimService(ClaimsDbContext db, ILogger<ClaimService> logger) : IClaimService
{
    [LoggerMessage(Level = LogLevel.Information, Message = "Claim {ClaimId} rejected")]
    private partial void LogClaimRejected(int claimId);
}
```

Benefits: no boxing, the `IsEnabled` check is generated, compile-time validation of placeholders vs parameters, consistent event IDs. Use it for code that runs on every request; plain `LogXxx` is fine elsewhere. If you compute something expensive only for a log line, guard it: `if (logger.IsEnabled(LogLevel.Debug)) { ... }`.

## 6. Scopes

A scope attaches properties to **every** log entry written inside it, without repeating them in each message.

```csharp
public async Task<ClaimDto> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct)
{
    using var _ = logger.BeginScope(new Dictionary<string, object> { ["ClaimId"] = id, ["Operation"] = "Approve" });

    logger.LogInformation("Loading claim");          // has ClaimId=1002, Operation=Approve
    // ...
    logger.LogInformation("Claim saved");            // same properties
}
```

ASP.NET Core already creates a scope per request containing `RequestId`, `RequestPath`, `ConnectionId` and (with tracing) `TraceId`/`SpanId`. Scopes appear only if the provider supports them: the console provider needs `"IncludeScopes": true` (`Logging:Console:FormatterOptions:IncludeScopes`); Serilog needs `.Enrich.FromLogContext()`.

## 7. Built-in Providers

| Provider | Package / call | Notes |
| --- | --- | --- |
| Console | `AddConsole()` (default) | Formatters: `simple`, `systemd`, `json`. Use `json` in containers |
| Debug | `AddDebug()` (default) | Visual Studio Output window |
| EventSource | `AddEventSourceLogger()` (default) | Cross-platform, read with `dotnet-trace` |
| EventLog | `AddEventLog()` (Windows) | Windows Event Log; Warning+ by default |
| Azure App Service | `Microsoft.Extensions.Logging.AzureAppServices` | Files/blob in App Service |
| Application Insights | `Microsoft.Extensions.Logging.ApplicationInsights` (or Azure Monitor OpenTelemetry) | Cloud telemetry |
| OpenTelemetry | `OpenTelemetry.Extensions.Hosting` + `builder.Logging.AddOpenTelemetry()` | Vendor-neutral export via OTLP (see the Observability page) |

There is **no built-in file provider**. For files, rolling, and rich sinks, use Serilog (or NLog).

## 8. Serilog Setup

```bash
dotnet add package Serilog.AspNetCore
dotnet add package Serilog.Sinks.Seq
# Serilog.AspNetCore already brings Console, File (via dependencies) and Settings.Configuration
```

**Program.cs**

```csharp
using Serilog;

// Bootstrap logger: captures errors during startup, before configuration is loaded
Log.Logger = new LoggerConfiguration()
    .WriteTo.Console()
    .CreateBootstrapLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);

    builder.Services.AddSerilog((services, lc) => lc
        .ReadFrom.Configuration(builder.Configuration)
        .ReadFrom.Services(services)
        .Enrich.FromLogContext()
        .Enrich.WithProperty("Application", "ClaimsApi"));
    // Older style, still common: builder.Host.UseSerilog((ctx, services, lc) => ...);

    // ... services
    var app = builder.Build();

    app.UseSerilogRequestLogging();   // one summary line per request (section 9)
    // ... middleware, endpoints
    app.Run();
}
catch (Exception ex)
{
    Log.Fatal(ex, "ClaimsApi terminated unexpectedly");
}
finally
{
    Log.CloseAndFlush();
}
```

**Configuration (sinks in appsettings.json)**

```json
{
  "Serilog": {
    "Using": [ "Serilog.Sinks.Console", "Serilog.Sinks.File", "Serilog.Sinks.Seq" ],
    "MinimumLevel": {
      "Default": "Information",
      "Override": {
        "Microsoft.AspNetCore": "Warning",
        "Microsoft.EntityFrameworkCore": "Warning"
      }
    },
    "WriteTo": [
      { "Name": "Console" },
      {
        "Name": "File",
        "Args": {
          "path": "logs/claimsapi-.log",
          "rollingInterval": "Day",
          "retainedFileCountLimit": 14,
          "formatter": "Serilog.Formatting.Compact.CompactJsonFormatter, Serilog.Formatting.Compact"
        }
      },
      { "Name": "Seq", "Args": { "serverUrl": "http://localhost:5341" } }
    ],
    "Enrich": [ "FromLogContext", "WithMachineName" ]
  }
}
```

Notes:

- With Serilog, the `Serilog` section replaces `Logging:LogLevel` for level control.
- **Seq** is a local/self-hosted log server with a UI for structured queries (`ClaimId = 1002 and @Level = 'Error'`). Run it in Docker: `docker run -d -e ACCEPT_EULA=Y -p 5341:80 datalust/seq` (check Seq docs for current auth settings).
- `WithMachineName` needs the `Serilog.Enrichers.Environment` package.
- Your code still uses `ILogger<T>`; Serilog plugs in as the provider. Avoid the static `Log.Information` in application code.

## 9. Request Logging

### Serilog request logging

`UseSerilogRequestLogging()` writes **one** line per request instead of the several lines ASP.NET Core writes by default:

```text
[10:15:22 INF] HTTP GET /api/claims/1002 responded 200 in 18.4211 ms
```

Add properties to that line:

```csharp
app.UseSerilogRequestLogging(options =>
{
    options.EnrichDiagnosticContext = (diag, http) =>
    {
        diag.Set("UserId", http.User.FindFirst("sub")?.Value ?? "anonymous");
        diag.Set("ClientIp", http.Connection.RemoteIpAddress?.ToString());
    };
});
```

Place it **after** `UseStaticFiles` / health checks if you don't want those logged, and before the endpoints you want timed.

### Built-in HTTP logging

Without Serilog, use the built-in HTTP logging middleware:

```csharp
builder.Services.AddHttpLogging(o =>
{
    o.LoggingFields = HttpLoggingFields.RequestMethod | HttpLoggingFields.RequestPath
                    | HttpLoggingFields.ResponseStatusCode | HttpLoggingFields.Duration;
    o.CombineLogs = true;   // one entry per request (.NET 8+)
});

app.UseHttpLogging();
```

Requires `"Microsoft.AspNetCore.HttpLogging.HttpLoggingMiddleware": "Information"` in `Logging:LogLevel`. It can log headers and bodies (`RequestBody`, `ResponseBody`), but **don't** enable bodies in production: claim bodies contain personal and medical data. Sensitive headers like `Authorization` are redacted unless you explicitly allow them. `AddW3CLogging()` writes W3C-format access log files.

## 10. Correlation IDs

A correlation id lets you find every log line (across services) for one request.

- ASP.NET Core already uses **W3C Trace Context**: an incoming `traceparent` header is honoured, and `Activity.Current.TraceId` is put into the logging scope. With OpenTelemetry the same id flows to downstream `HttpClient` calls automatically.
- Return the id to clients (ProblemDetails `traceId`, see the Error Handling page) so they can quote it.
- If your organisation uses a custom header such as `X-Correlation-ID`, a small middleware can read or create it and add it to a scope:

```csharp
namespace ClaimsApi.Middleware;

public sealed class CorrelationIdMiddleware(RequestDelegate next, ILogger<CorrelationIdMiddleware> logger)
{
    private const string Header = "X-Correlation-ID";

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = context.Request.Headers[Header].FirstOrDefault()
                            ?? System.Diagnostics.Activity.Current?.TraceId.ToString()
                            ?? context.TraceIdentifier;

        context.Response.OnStarting(() =>
        {
            context.Response.Headers[Header] = correlationId;
            return Task.CompletedTask;
        });

        using (logger.BeginScope(new Dictionary<string, object> { ["CorrelationId"] = correlationId }))
        {
            await next(context);
        }
    }
}

// Program.cs (early in the pipeline)
app.UseMiddleware<CorrelationIdMiddleware>();
```

Validate the incoming header length/format so a client cannot inject huge or malicious values into your logs.

## 11. What Not to Log

ClaimsApi handles **health insurance data**: patient names, dates of birth, diagnoses, claim amounts tied to people. Logs are copied to many systems, kept for months and read by many people, so treat them as less protected than the database.

| Never log | Instead |
| --- | --- |
| Patient names, DOB, addresses, phone, email (PII) | Log `PatientId`, `ClaimId`, `PolicyId` |
| Medical details / diagnoses | Log the claim id and status |
| Passwords, JWTs, refresh tokens, API keys | Log the user id (`sub`) or a key id |
| Connection strings, client secrets | Log the server/database name only if needed |
| Full request/response bodies | Log selected, non-sensitive fields |
| Card or bank numbers, government IDs | Never; mask if absolutely required (`****1234`) |

```csharp
// Bad: patient name in logs
logger.LogInformation("Claim {ClaimId} for patient {PatientName}", dto.ClaimId, dto.PatientName);

// Good: an identifier you can look up with proper access control
logger.LogInformation("Claim {ClaimId} for patient {PatientId}", claim.ClaimId, policy.PatientId);
```

Other safeguards: don't use `{@Dto}` destructuring on DTOs that contain names; keep `EnableSensitiveDataLogging()` in EF Core for Development only (it logs parameter values); consider the `Microsoft.Extensions.Compliance.Redaction` package for data classification and redaction on larger systems; restrict who can read production logs and set retention.

## 12. Log Levels by Environment

| Category | Development | Staging | Production |
| --- | --- | --- | --- |
| `Default` / `ClaimsApi` | `Debug` | `Information` | `Information` (or `Warning` for very high traffic) |
| `Microsoft.AspNetCore` | `Information` or `Warning` | `Warning` | `Warning` |
| `Microsoft.EntityFrameworkCore.Database.Command` | `Information` (see SQL) | `Warning` | `Warning` |
| `Microsoft.Hosting.Lifetime` | `Information` | `Information` | `Information` (startup/shutdown) |
| HTTP body logging | Allowed with test data | Off | Off |
| `EnableSensitiveDataLogging` | On if needed | Off | Off |

Turn levels up temporarily in production via configuration (environment variable or a reloadable config source) rather than redeploying.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Inject `ILogger<T>`; the category is the type's full name and drives filtering.
- Levels: Trace < Debug < Information < Warning < Error < Critical; the configured minimum and above are written.
- Use message templates with named placeholders, never string interpolation.
- Pass the exception as the first argument to `LogError`.
- `[LoggerMessage]` source generator gives allocation-free, compile-checked logging for hot paths.
- Scopes add properties to every entry inside them; enable `IncludeScopes` or `Enrich.FromLogContext()`.
- No built-in file provider; Serilog adds sinks (console, file, Seq) and a single-line request log.
- Use the W3C trace id (or `X-Correlation-ID`) to tie logs together and return it to clients.
- Never log PII (patient names), secrets, tokens or full bodies.

**Cheat sheet**

```csharp
public class ClaimService(ILogger<ClaimService> logger)
{
    void Example(int id, Exception ex)
    {
        logger.LogInformation("Claim {ClaimId} approved", id);
        logger.LogError(ex, "Saving claim {ClaimId} failed", id);
        using var scope = logger.BeginScope(new Dictionary<string, object> { ["ClaimId"] = id });
        if (logger.IsEnabled(LogLevel.Debug)) logger.LogDebug("Expensive {Data}", Compute());
    }
}

[LoggerMessage(Level = LogLevel.Information, Message = "Claim {ClaimId} approved")]
static partial void ClaimApproved(ILogger logger, int claimId);

// appsettings: "Logging": { "LogLevel": { "Default": "Information", "Microsoft.AspNetCore": "Warning" } }

// Serilog
builder.Services.AddSerilog((sp, lc) => lc.ReadFrom.Configuration(builder.Configuration).Enrich.FromLogContext());
app.UseSerilogRequestLogging();

// Built-in HTTP logging
builder.Services.AddHttpLogging(o => o.CombineLogs = true);
app.UseHttpLogging();
```

**Checklist**

- [ ] Inject `ILogger<ClaimService>` and log a business event with placeholders
- [ ] Configure `Logging:LogLevel` per category in appsettings and per environment
- [ ] Explain why `$"..."` in a log call is wrong (CA2254)
- [ ] Write a `[LoggerMessage]` partial method and use it
- [ ] Add a scope with `ClaimId` and see it in console JSON output
- [ ] Set up Serilog with console, rolling file and Seq sinks plus a bootstrap logger
- [ ] Enable request logging (Serilog or `UseHttpLogging`) without bodies
- [ ] Return and log a correlation/trace id
- [ ] Review logs for PII: replace patient names with ids

**Interview questions (short answers)**

1. **What is a log category?** A name attached to a logger (by default the full type name with `ILogger<T>`) used to filter levels per area of code.
2. **List the log levels in order.** Trace, Debug, Information, Warning, Error, Critical (and None to disable).
3. **What is structured logging?** Logging events with named properties (from a message template) that sinks store and query, not just text.
4. **Why avoid string interpolation in log calls?** It loses properties, builds the string even when the level is off, and breaks grouping by template.
5. **What does `[LoggerMessage]` do?** A source generator that creates strongly typed, allocation-free logging methods with built-in level checks.
6. **What is a logging scope?** A set of properties attached to all log entries created within a `using BeginScope(...)` block.
7. **How do you change log levels without code changes?** Configuration: `Logging:LogLevel` in appsettings, environment variables, or a reloadable config source.
8. **Does ASP.NET Core have a file logger?** No; use Serilog, NLog or a hosting provider.
9. **What does `UseSerilogRequestLogging` do?** Writes one summary event per request (method, path, status, elapsed) instead of several framework events.
10. **Why use a bootstrap logger in Serilog?** To capture failures during startup before configuration and DI are ready.
11. **What is a correlation id?** An id shared by all logs of one request (and downstream calls) so they can be found together; ASP.NET Core uses the W3C trace id.
12. **What should never be logged?** PII such as patient names, medical data, passwords, tokens, secrets, connection strings and full request bodies.
13. **How do you log an exception properly?** `logger.LogError(ex, "Message {Id}", id)` so the stack trace is captured as structured data.
14. **What levels would you use in production?** Information for app code, Warning for Microsoft/EF Core categories, raising temporarily when diagnosing.
15. **How does EF Core SQL logging work?** The `Microsoft.EntityFrameworkCore.Database.Command` category at Information logs executed SQL; parameter values only with `EnableSensitiveDataLogging`.
