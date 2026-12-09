# Application Insights & Azure Monitor

How to see what the Claims platform is doing in production: Azure Monitor's building blocks (metrics, logs, Log Analytics, alerts, workbooks), Application Insights with the Azure Monitor OpenTelemetry Distro for ASP.NET Core, custom spans, metrics and logs, end-to-end correlation across API → Service Bus → Function, KQL queries, alerts, and keeping the bill under control.

## 1. Azure Monitor Overview

**Azure Monitor** is the umbrella for all monitoring data in Azure. **Application Insights** is its application performance monitoring (APM) feature.

```mermaid
graph LR
  API["ca-claims-api (OpenTelemetry)"] --> AI["appi-claims-dev"]
  FN["func-claims-dev"] --> AI
  SPA["Claims Portal (JS SDK)"] --> AI
  AI --> LAW["log-claims-dev Log Analytics workspace"]
  RES["Azure resources (SQL, Service Bus, Key Vault)"] -->|diagnostic settings| LAW
  RES -->|platform metrics| MET["Azure Monitor Metrics"]
  LAW --> Q["KQL queries, workbooks, log alerts"]
  MET --> MA["metric alerts, dashboards"]
  MA --> AG["Action group: email, Teams, webhook"]
  Q --> AG
```

| Building block | What it is | Examples |
| --- | --- | --- |
| **Metrics** | Numeric time series, lightweight, near real time, retained ~93 days (check docs) | CPU %, request count, Service Bus active messages, DTU % |
| **Logs** | Structured records stored in a **Log Analytics workspace**, queried with **KQL** | Requests, exceptions, traces, SQL audit, Key Vault access logs |
| **Log Analytics workspace** | The storage and query engine for logs; set retention and access here | `log-claims-dev` |
| **Alerts** | Rules on metrics, logs or activity log that fire **action groups** | "Failed requests > 5% for 5 min" |
| **Workbooks** | Interactive reports mixing KQL, metrics, text and parameters | "Claims API health" workbook |
| **Dashboards** | Pinned tiles in the Azure portal; Azure Managed Grafana is another option | Ops overview |
| **Activity log** | Control-plane events: who created/changed/deleted resources | "Who disabled public access on SQL?" |

## 2. Application Insights (Workspace-Based)

Application Insights resources are now **workspace-based**: telemetry is stored in a Log Analytics workspace (classic resources were retired). One workspace per environment is a common pattern, shared by App Insights and diagnostic settings so you can join app and platform data in one query.

```bash
az monitor log-analytics workspace create -g rg-claims-dev -n log-claims-dev -l centralindia \
  --retention-time 30

WS_ID=$(az monitor log-analytics workspace show -g rg-claims-dev -n log-claims-dev --query id -o tsv)

az monitor app-insights component create -g rg-claims-dev -a appi-claims-dev -l centralindia \
  --workspace $WS_ID --kind web --application-type web

az monitor app-insights component show -g rg-claims-dev -a appi-claims-dev --query connectionString -o tsv
```

```bicep
resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-claims-dev'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: 2 }     // dev safety net
  }
}

resource appi 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-claims-dev'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: law.id
    DisableLocalAuth: true                     // require Entra auth for ingestion (see below)
  }
}

output appInsightsConnectionString string = appi.properties.ConnectionString
```

Use the **connection string** (not the old instrumentation key alone). It identifies where to send data; it is not a strong secret, but keep it in configuration, not code. Setting `DisableLocalAuth` requires the app to authenticate with Entra ID (managed identity + **Monitoring Metrics Publisher** role) to send telemetry.

## 3. Azure Monitor OpenTelemetry Distro for ASP.NET Core

The recommended way to instrument .NET apps is **OpenTelemetry (OTel)** with the **Azure Monitor OpenTelemetry Distro** (`Azure.Monitor.OpenTelemetry.AspNetCore`). It wires up tracing, metrics and logging with exporters to Application Insights. The older `Microsoft.ApplicationInsights.AspNetCore` SDK still works but new code should use OTel (check current guidance on the classic SDK's support status).

```bash
dotnet add package Azure.Monitor.OpenTelemetry.AspNetCore
```

```csharp
// Program.cs (Claims API)
using Azure.Identity;
using Azure.Monitor.OpenTelemetry.AspNetCore;
using OpenTelemetry.Resources;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOpenTelemetry()
    .UseAzureMonitor(o =>
    {
        // Reads APPLICATIONINSIGHTS_CONNECTION_STRING from config/env if not set here
        o.Credential = new DefaultAzureCredential();       // Entra auth for ingestion (optional)
        o.SamplingRatio = 0.5f;                             // keep 50% of traces (see section 9)
    })
    .ConfigureResource(r => r.AddService(serviceName: "claims-api", serviceVersion: "1.4.0"))
    .WithTracing(t => t.AddSource("Claims.Api"))           // our custom ActivitySource
    .WithMetrics(m => m.AddMeter("Claims.Api"));             // our custom Meter

builder.Services.AddSingleton<ClaimsTelemetry>();

var app = builder.Build();
```

```json
{
  "APPLICATIONINSIGHTS_CONNECTION_STRING": "InstrumentationKey=<placeholder>;IngestionEndpoint=https://<region>.in.applicationinsights.azure.com/;ApplicationId=<placeholder>"
}
```

`serviceName` becomes the **cloud role name** (the node name in the application map). Give each service a distinct name: `claims-api`, `claims-functions`, `claims-portal`.

**.NET Aspire:** the ServiceDefaults project already configures OpenTelemetry; you add `UseAzureMonitor()` when the connection string is present. See "Azure Developer CLI (azd) & .NET Aspire on Azure".

**Azure Functions (isolated worker):** use `Microsoft.Azure.Functions.Worker.OpenTelemetry` together with the Azure Monitor exporter, and set `"telemetryMode": "OpenTelemetry"` in `host.json` (check the current Functions docs for exact setup).

## 4. What Is Collected Automatically

| Telemetry | Source | App Insights table (workspace) |
| --- | --- | --- |
| Incoming HTTP **requests** (URL, status, duration) | ASP.NET Core instrumentation | `AppRequests` (`requests` in classic queries) |
| Outgoing **dependencies**: HTTP calls, SQL (`SqlClient`/EF Core), Azure SDK calls (Blob, Service Bus, Key Vault) | HttpClient, SqlClient, Azure SDK `ActivitySource`s | `AppDependencies` |
| **Exceptions** (unhandled and logged with exception) | ASP.NET Core / ILogger | `AppExceptions` |
| **Traces** (log messages via `ILogger`) | Logging provider | `AppTraces` |
| **Metrics** (request rate, duration histograms, runtime metrics) | ASP.NET Core / runtime meters | `AppMetrics`, standard metrics |
| Live Metrics stream | Distro | (not stored) |

In the Application Insights blade you query with classic names (`requests`, `dependencies`, `exceptions`, `traces`, `customMetrics`); in the Log Analytics workspace directly you use `AppRequests`, `AppDependencies` etc. Column names differ slightly (`duration` vs `DurationMs`, `name` vs `Name`). The examples below use the App Insights names.

By default, the default log level filter applies; set `Logging:LogLevel` so you don't ship `Debug` logs to production.

## 5. Custom Telemetry

### Spans with ActivitySource

```csharp
using System.Diagnostics;
using System.Diagnostics.Metrics;

public sealed class ClaimsTelemetry : IDisposable
{
    public static readonly ActivitySource Source = new("Claims.Api");
    private readonly Meter _meter = new("Claims.Api", "1.0.0");

    public Counter<long> ClaimsApproved { get; }
    public Histogram<double> ApprovalAmount { get; }
    public UpDownCounter<int> PendingClaims { get; }

    public ClaimsTelemetry()
    {
        ClaimsApproved = _meter.CreateCounter<long>("claims.approved", unit: "{claim}", description: "Claims approved");
        ApprovalAmount = _meter.CreateHistogram<double>("claims.approval_amount", unit: "INR");
        PendingClaims  = _meter.CreateUpDownCounter<int>("claims.pending");
    }

    public void Dispose() => _meter.Dispose();
}
```

```csharp
public class ClaimsService(AppDbContext db, ServiceBusSender sender, ClaimsTelemetry telemetry, ILogger<ClaimsService> log)
{
    public async Task ApproveAsync(int claimId, CancellationToken ct)
    {
        using var activity = ClaimsTelemetry.Source.StartActivity("ApproveClaim");
        activity?.SetTag("claim.id", claimId);

        var claim = await db.Claims.Include(c => c.Hospital).SingleAsync(c => c.ClaimId == claimId, ct);
        activity?.SetTag("claim.hospital", claim.Hospital.Name);

        if (claim.Status != "Pending")
        {
            activity?.SetStatus(ActivityStatusCode.Error, "Claim not pending");
            log.LogWarning("Claim {ClaimId} cannot be approved from status {Status}", claimId, claim.Status);
            throw new InvalidOperationException($"Claim {claimId} is {claim.Status}");
        }

        claim.Status = "Approved";
        await db.SaveChangesAsync(ct);

        await sender.SendMessageAsync(new ServiceBusMessage(BinaryData.FromObjectAsJson(new { claim.ClaimId }))
        {
            Subject = "ClaimApproved",
            MessageId = $"claim-approved-{claim.ClaimId}"
        }, ct);

        // Metrics with dimensions (keep dimension values low-cardinality: hospital yes, claimId no)
        telemetry.ClaimsApproved.Add(1, new KeyValuePair<string, object?>("hospital", claim.Hospital.Name));
        telemetry.ApprovalAmount.Record((double)claim.Amount, new KeyValuePair<string, object?>("hospital", claim.Hospital.Name));

        log.LogInformation("Claim {ClaimId} approved for {Amount} at {Hospital}", claim.ClaimId, claim.Amount, claim.Hospital.Name);
    }
}
```

- `StartActivity` returns `null` when nobody listens (or the trace is sampled out), hence `?.`.
- The span appears as a dependency/child operation under the incoming request in the transaction view.
- **Don't** use high-cardinality values (claim ID, user ID) as metric dimensions; put them on spans and logs instead.

### Structured logs with ILogger

Use **message templates**, not string interpolation. Named placeholders become queryable custom dimensions.

```csharp
log.LogInformation("Claim {ClaimId} approved for {Amount}", claim.ClaimId, claim.Amount);   // good
log.LogInformation($"Claim {claim.ClaimId} approved");                                       // bad: no structure, extra allocations
```

Even better for hot paths: source-generated logging (`[LoggerMessage]`). Never log patient names, tokens or full request bodies (see "Protecting Sensitive Data (PII & PHI)" in Security).

## 6. Correlation Across API → Service Bus → Function

OpenTelemetry uses **W3C Trace Context**: every operation has a `trace-id` (whole transaction) and `span-id` (one step). The Azure SDKs propagate it:

- HttpClient adds a `traceparent` header to outgoing calls.
- **Service Bus** `ServiceBusSender` stamps the message with a `Diagnostic-Id` / `traceparent` application property.
- The Functions Service Bus trigger reads it, so the Function execution is a child of the API request.

```mermaid
sequenceDiagram
  participant P as Claims Portal
  participant A as Claims API
  participant S as SQL
  participant B as Service Bus claim-approved
  participant F as Notification Function
  P->>A: POST /api/claims/1002/approve (traceparent T1)
  A->>S: UPDATE Claims (span, trace T1)
  A->>B: Send ClaimApproved (traceparent T1 in message)
  B-->>F: Trigger (continues trace T1)
  F->>F: Send email (span, trace T1)
```

In the portal, open the failed or slow request → **End-to-end transaction details** to see every step on one timeline. In KQL, join on `operation_Id` (the trace ID):

```kusto
union requests, dependencies, traces, exceptions
| where operation_Id == "4bf92f3577b34da6a3ce929d0e0e4736"
| project timestamp, itemType, cloud_RoleName, name, duration, success, message
| order by timestamp asc
```

For the browser, the Application Insights JavaScript SDK (or OTel web) can start the trace in the SPA so you see portal → API → Function. Allow its endpoint in your CSP `connect-src`.

## 7. Live Metrics and Application Map

- **Live Metrics**: real-time (about 1 second) request rate, failures, dependency calls, CPU/memory, and sample failures across all instances. Use during deployments and incidents. Not stored, and not affected by sampling.
- **Application map**: auto-drawn topology from telemetry: `claims-api` → SQL, Service Bus, Blob; `claims-functions` → SendGrid/HTTP. Each node shows call volume, average duration and failure rate. A red node is where to look first. Requires distinct cloud role names.
- **Failures** and **Performance** blades: group by operation, drill into samples, see the top exceptions and slowest dependencies.
- **Transaction search**: find individual events by time, type or custom property.

## 8. KQL Basics

**Kusto Query Language** reads top to bottom: start with a table, then pipe (`|`) through operators.

| Operator | Purpose |
| --- | --- |
| `where` | Filter rows |
| `project` | Choose/rename columns |
| `extend` | Add computed columns |
| `summarize ... by` | Aggregate (`count()`, `avg()`, `percentile()`, `dcount()`) |
| `bin(timestamp, 5m)` | Bucket times for charts |
| `order by` / `top N by` | Sort / take top N |
| `join` | Combine tables |
| `render timechart` | Chart the result |
| `ago(1h)` | Relative time |

**Failed requests by operation (last 24 h)**

```kusto
requests
| where timestamp > ago(24h)
| summarize total = count(), failed = countif(success == false) by operation_Name
| extend failureRate = round(100.0 * failed / total, 2)
| where failed > 0
| order by failed desc
```

**Slow dependencies (p95 over 500 ms)**

```kusto
dependencies
| where timestamp > ago(1h)
| summarize calls = count(), p95 = percentile(duration, 95), avgMs = avg(duration) by type, target, name
| where p95 > 500
| order by p95 desc
```

**Claims approved per hour, by hospital, from the custom metric**

```kusto
customMetrics
| where timestamp > ago(7d)
| where name == "claims.approved"
| extend hospital = tostring(customDimensions["hospital"])
| summarize approved = sum(valueSum) by bin(timestamp, 1h), hospital
| render timechart
```

**Exceptions with the related request**

```kusto
exceptions
| where timestamp > ago(24h)
| join kind=inner (requests | project operation_Id, requestName = name, resultCode) on operation_Id
| summarize count() by type, outerMessage, requestName
| top 10 by count_
```

**Find a claim in structured logs**

```kusto
traces
| where timestamp > ago(1d)
| where customDimensions["ClaimId"] == "1002"
| project timestamp, severityLevel, message, cloud_RoleName
| order by timestamp asc
```

**Service Bus dead-letter count (platform metrics via diagnostic settings)**

```kusto
AzureMetrics
| where ResourceProvider == "MICROSOFT.SERVICEBUS" and MetricName == "DeadletteredMessages"
| summarize maxDlq = max(Maximum) by bin(TimeGenerated, 15m), Resource
```

Exact metric and column names vary; check the table schema in the query editor.

## 9. Alerts

| Alert type | Evaluates | Good for | Example |
| --- | --- | --- | --- |
| **Metric alert** | Platform or custom metrics, near real time | Thresholds on rates and resources | Server errors > 10 in 5 min; Service Bus DLQ > 0 |
| **Log search alert** | A KQL query on a schedule | Complex conditions, joins, text | Failure rate of `POST /api/claims` > 5% |
| **Activity log alert** | Control-plane events, service health | Governance | Someone deleted a resource; Azure service incident in Central India |
| **Smart detection / anomaly** | ML on telemetry | Unexpected spikes | Sudden rise in failure rate |

**Action groups** define who gets notified and how: email, SMS, push, voice, webhook, Logic App, Azure Function, ITSM, Teams via webhook/Logic App. Reuse one action group per team.

```bash
az monitor action-group create -g rg-claims-dev -n ag-claims-oncall \
  --short-name claimsops --action email oncall oncall@example.com

APPI_ID=$(az monitor app-insights component show -g rg-claims-dev -a appi-claims-dev --query id -o tsv)

# Metric alert: failed requests
az monitor metrics alert create -g rg-claims-dev -n alert-claims-failed-requests \
  --scopes $APPI_ID --condition "count requests/failed > 10" \
  --window-size 5m --evaluation-frequency 1m --severity 2 \
  --action ag-claims-oncall --description "Claims API failed requests > 10 in 5 min"

# Log search alert: failure rate on approve endpoint
az monitor scheduled-query create -g rg-claims-dev -n alert-claims-approve-failure-rate \
  --scopes $APPI_ID --severity 2 --evaluation-frequency 5m --window-size 15m \
  --condition "count 'FailedApprovals' > 5" \
  --condition-query FailedApprovals="requests | where name has 'approve' and success == false" \
  --action-groups $(az monitor action-group show -g rg-claims-dev -n ag-claims-oncall --query id -o tsv)
```

CLI syntax for scheduled queries changes between versions; check `az monitor scheduled-query create --help`.

**Alert hygiene:** alert on symptoms users feel (error rate, latency, backlog), not every CPU blip. Every alert should be actionable and link to a runbook. Tune thresholds to avoid alert fatigue.

## 10. Sampling and Cost Control

**Log Analytics ingestion is often one of the top drivers of an Azure bill** for app teams, because chatty logs and 100% trace capture grow with traffic. Pricing is per GB ingested plus retention beyond the included period (illustrative; check the pricing calculator and Microsoft Learn for commitment tiers and Basic/Auxiliary log plans).

| Lever | How |
| --- | --- |
| **Sampling** | `SamplingRatio` in the distro (fixed-rate). Keeps whole traces together. Metrics remain accurate because they are pre-aggregated. Newer distro versions may offer rate-limited sampling; check docs |
| **Log levels** | `Logging:LogLevel:Default = Warning` in production; `Information` only for your namespaces; suppress noisy categories (`Microsoft.EntityFrameworkCore.Database.Command`) |
| **Don't log bodies** | No request/response payloads or large objects |
| **Daily cap** | `dailyQuotaGb` on the workspace as a safety net (data is dropped after the cap, so you can lose visibility) |
| **Retention** | 30 days interactive for dev; archive or long-term retention only where required |
| **Table plans** | Basic/Auxiliary logs for high-volume, rarely queried data (cheaper ingestion, limited queries) |
| **Diagnostic settings** | Send only the log categories you need (e.g. not every verbose category for every resource) |
| **Filter at source** | OTel processors to drop health-check requests (`/health/ready`) |

```csharp
// Drop health-probe requests from tracing (the distro already adds ASP.NET Core instrumentation; configure its options)
using OpenTelemetry.Instrumentation.AspNetCore;

builder.Services.Configure<AspNetCoreTraceInstrumentationOptions>(o =>
    o.Filter = ctx => !ctx.Request.Path.StartsWithSegments("/health"));
```

Check usage with:

```kusto
Usage
| where TimeGenerated > ago(30d)
| summarize GB = sum(Quantity) / 1024 by DataType
| order by GB desc
```

See "Cost Management & Avoiding Surprise Bills" and set a budget alert on the resource group.

## 11. Availability Tests

**Standard availability tests** ping a URL from multiple Azure locations every few minutes and alert when it fails from several locations.

- Test `https://api.claims.example.com/health/ready` (a lightweight health endpoint, see "Deployment" in Web API) and the portal home page.
- Configure expected status code, timeout, SSL certificate expiry checks, and custom headers.
- Results land in `availabilityResults`; an alert rule is created with the test.
- For multi-step or authenticated checks, write a timer-triggered Function that uses `TelemetryClient.TrackAvailability` (or an OTel equivalent) to report custom availability.
- Classic URL ping tests are being retired; use Standard tests (check docs).

## 12. Dashboards and Workbooks

- **Workbooks**: the main reporting tool. Combine KQL queries, metrics, parameters (time range, environment, hospital) and markdown. Build a "Claims API health" workbook: request rate, failure rate, p95 latency, top exceptions, Service Bus backlog, claims approved per hour. Save in the resource group and deploy via Bicep/ARM for consistency.
- **Azure dashboards**: pin charts and queries for a quick wall view.
- **Azure Managed Grafana**: if your team already uses Grafana; it reads Azure Monitor metrics and logs.
- Built-in **insights** for services (Container insights, SQL insights, Storage insights) give ready-made workbooks.

## 13. Diagnostic Settings for Platform Logs

Azure resources emit **platform metrics** automatically, but **resource logs** (e.g. SQL errors and audit, Key Vault access, Service Bus operational logs, APIM gateway logs, Front Door access/WAF logs) are only kept if you create a **diagnostic setting** that sends them to a destination.

```bash
KV_ID=$(az keyvault show -n kv-claims-dev --query id -o tsv)

az monitor diagnostic-settings create -n diag-kv-to-law --resource $KV_ID \
  --workspace $WS_ID \
  --logs '[{"categoryGroup":"audit","enabled":true}]' \
  --metrics '[{"category":"AllMetrics","enabled":true}]'

SB_ID=$(az servicebus namespace show -g rg-claims-dev -n sb-claims-dev --query id -o tsv)
az monitor diagnostic-settings create -n diag-sb-to-law --resource $SB_ID --workspace $WS_ID \
  --logs '[{"categoryGroup":"allLogs","enabled":true}]' --metrics '[{"category":"AllMetrics","enabled":true}]'
```

Destinations: Log Analytics (query and alert), Storage account (cheap archive), Event Hubs (stream to a SIEM like Sentinel or Splunk). At scale, enforce diagnostic settings with **Azure Policy** rather than per-resource scripts.

```kusto
// Who read secrets from Key Vault in the last day?
AzureDiagnostics
| where ResourceProvider == "MICROSOFT.KEYVAULT" and OperationName == "SecretGet"
| summarize count() by identity_claim_appid_g, CallerIPAddress, bin(TimeGenerated, 1h)
```

Many services now write to **resource-specific tables** (e.g. `AZKVAuditLogs`) instead of `AzureDiagnostics`; check which mode your diagnostic setting uses.

## 14. Common Mistakes

- Using only `Console.WriteLine` or file logs; nothing reaches Application Insights.
- One shared cloud role name for every service, so the application map shows a single blob.
- String-interpolated logs that lose structure.
- High-cardinality metric dimensions (claim ID, user ID) that explode metric series.
- 100% sampling and `Information`-level logging from every library in production, then a surprise bill.
- Logging PII, tokens or full bodies.
- Forgetting diagnostic settings, so there are no Key Vault or SQL audit logs when you need them.
- Alerts that fire constantly and get ignored, or no alerts at all.
- Hard-coding the connection string in code instead of configuration.
- Daily cap too low in production, silently dropping telemetry during an incident.

## 15. Practice

1. **Instrument the Claims API.** Add `Azure.Monitor.OpenTelemetry.AspNetCore`, call `UseAzureMonitor()`, set the service name to `claims-api`, and confirm requests and SQL dependencies appear in the Performance blade.
   *Hint:* telemetry can take a few minutes to appear; Live Metrics shows data almost immediately.

2. **Custom metric and span.** Add the `ClaimsTelemetry` class, approve claims 1002 and 1007, then chart `claims.approved` by hospital with the KQL query from section 8.
   *Hint:* register `.AddMeter("Claims.Api")` and `.AddSource("Claims.Api")` or nothing is exported.

3. **End-to-end trace.** Approve a claim so the API sends to `claim-approved` and the Function sends a notification. Find the transaction and confirm the Function execution shares the API request's `operation_Id`.
   *Hint:* use the end-to-end transaction view, or `union requests, dependencies | where operation_Id == "<id>"`.

4. **Alert.** Create an action group with your email and a log search alert that fires when `POST` approve requests fail more than 5 times in 15 minutes. Trigger it by approving an already-approved claim repeatedly.
   *Hint:* the service throws for non-Pending claims; map that to a 409 or let it be a 500 for the test.

5. **Cost review.** Run the `Usage` query, find the top data type, and reduce it (log levels, sampling, health-check filtering). Set a workspace daily cap for dev.
   *Hint:* `AppTraces` and `AppDependencies` are often the largest.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Azure Monitor = metrics + logs (Log Analytics) + alerts + workbooks; Application Insights is its APM feature and is workspace-based.
- Use the Azure Monitor OpenTelemetry Distro: `AddOpenTelemetry().UseAzureMonitor()` with `APPLICATIONINSIGHTS_CONNECTION_STRING`.
- Requests, dependencies (HTTP, SQL, Azure SDK), exceptions and logs are collected automatically.
- Custom spans via `ActivitySource`, metrics via `Meter`; register their names with `AddSource`/`AddMeter`.
- Structured logging with message templates; no PII.
- W3C trace context flows through HttpClient, Service Bus and Functions; `operation_Id` ties a transaction together.
- Distinct cloud role names make the application map useful.
- Metric alerts for thresholds, log alerts for KQL conditions, action groups for notifications.
- Ingestion volume drives cost: sampling, log levels, filtering, retention and daily caps.
- Resource logs require diagnostic settings.

**Cheat sheet**

```bash
az monitor log-analytics workspace create -g rg-claims-dev -n log-claims-dev -l centralindia --retention-time 30
az monitor app-insights component create -g rg-claims-dev -a appi-claims-dev -l centralindia --workspace $WS_ID
az monitor app-insights component show -g rg-claims-dev -a appi-claims-dev --query connectionString -o tsv
az monitor action-group create -g rg-claims-dev -n ag-claims-oncall --short-name claimsops --action email oncall oncall@example.com
az monitor metrics alert create -g rg-claims-dev -n alert-failed --scopes $APPI_ID \
  --condition "count requests/failed > 10" --window-size 5m --action ag-claims-oncall
az monitor diagnostic-settings create -n diag-kv --resource $KV_ID --workspace $WS_ID \
  --logs '[{"categoryGroup":"audit","enabled":true}]'
```

```csharp
builder.Services.AddOpenTelemetry()
    .UseAzureMonitor()
    .ConfigureResource(r => r.AddService("claims-api"))
    .WithTracing(t => t.AddSource("Claims.Api"))
    .WithMetrics(m => m.AddMeter("Claims.Api"));

static readonly ActivitySource Source = new("Claims.Api");
using var activity = Source.StartActivity("ApproveClaim");
activity?.SetTag("claim.id", 1002);

var meter = new Meter("Claims.Api");
var approved = meter.CreateCounter<long>("claims.approved");
approved.Add(1, new KeyValuePair<string, object?>("hospital", "Lifeline"));

log.LogInformation("Claim {ClaimId} approved for {Amount}", 1002, 120000);
```

```kusto
requests | where success == false | summarize count() by operation_Name | order by count_ desc
dependencies | summarize p95 = percentile(duration, 95) by target | where p95 > 500
customMetrics | where name == "claims.approved" | summarize sum(valueSum) by bin(timestamp, 1h)
```

**Checklist**

- [ ] Create a Log Analytics workspace and a workspace-based Application Insights resource
- [ ] Add the Azure Monitor OpenTelemetry Distro to the Claims API with a distinct service name
- [ ] Emit custom spans (`ActivitySource`), metrics (`Meter`) and structured logs (`ILogger`)
- [ ] Follow one transaction from API through Service Bus to the Function
- [ ] Write KQL for failures by operation, slow dependencies and custom metrics
- [ ] Create an action group, a metric alert and a log search alert
- [ ] Configure sampling, log levels, health-check filtering and a dev daily cap
- [ ] Add a Standard availability test on the health endpoint
- [ ] Send Key Vault, SQL and Service Bus resource logs via diagnostic settings

**Interview questions (short answers)**

1. **Azure Monitor vs Application Insights?** Azure Monitor is the overall monitoring platform for metrics, logs and alerts; Application Insights is its APM feature for application telemetry.
2. **What is a Log Analytics workspace?** The store and query engine for log data, queried with KQL, where retention and access are configured.
3. **Metrics vs logs?** Metrics are lightweight numeric time series for near-real-time alerting; logs are rich structured records for detailed querying.
4. **How do you instrument ASP.NET Core today?** With the Azure Monitor OpenTelemetry Distro: `AddOpenTelemetry().UseAzureMonitor()` plus a connection string.
5. **What is collected automatically?** Incoming requests, outgoing dependencies (HTTP, SQL, Azure SDK), exceptions, logs and standard metrics.
6. **How do you add a custom span?** Create an `ActivitySource`, register it with `AddSource`, and call `StartActivity` around the work.
7. **How do you add a custom metric?** Create a `Meter` and instruments like `Counter<T>` or `Histogram<T>`, and register it with `AddMeter`.
8. **How does correlation work across Service Bus?** The SDK writes W3C trace context into message properties and the consumer continues the trace, so all telemetry shares an `operation_Id`.
9. **What is the application map?** An auto-generated diagram of components and dependencies with call counts, latency and failure rates.
10. **What is sampling and why use it?** Keeping only a percentage of traces to cut ingestion cost while preserving complete transactions and accurate pre-aggregated metrics.
11. **Metric alert vs log search alert?** Metric alerts evaluate metric thresholds in near real time; log search alerts run KQL on a schedule for complex conditions.
12. **What is an action group?** A reusable set of notification and automation actions triggered by alerts.
13. **What are diagnostic settings?** Configuration that routes a resource's platform logs and metrics to Log Analytics, Storage or Event Hubs.
14. **How do you control monitoring costs?** Sampling, sensible log levels, filtering noise, limiting diagnostic categories, retention settings, cheaper table plans and daily caps.
15. **Why give each service its own cloud role name?** So the application map, filters and queries can distinguish services.
