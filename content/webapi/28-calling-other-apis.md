# Calling Other APIs

Most APIs also call other APIs. This page covers why `new HttpClient()` per call is a bug, `IHttpClientFactory` with named and typed clients, the JSON helper methods, handling non-success responses, `DelegatingHandler` for auth headers and logging, resilience with `Microsoft.Extensions.Http.Resilience` (retries, timeouts, circuit breakers on Polly v8), cancellation, Refit, and testing HttpClient code with a fake handler.

The running example: ClaimsApi calls an external **hospital network directory** API (`https://api.hospitalnetwork.example`) to check that a hospital is an active network member before accepting a claim, and to notify the network when a claim is approved.

## 1. Why Not `new HttpClient()`

```csharp
// BAD: new client per call
public async Task<bool> IsActiveAsync(int hospitalId)
{
    using var client = new HttpClient();              // disposed after each call
    var json = await client.GetStringAsync($"https://api.hospitalnetwork.example/hospitals/{hospitalId}");
    ...
}
```

| Problem | Cause |
| --- | --- |
| **Socket exhaustion** | Disposing `HttpClient` closes the handler, but the OS keeps each closed TCP connection in `TIME_WAIT` for up to a few minutes. Under load you run out of ephemeral ports: `SocketException: Only one usage of each socket address...` |
| **No connection reuse** | Each call pays for a new TCP + TLS handshake |
| **Stale DNS** (the opposite mistake) | A single `static HttpClient` reused forever keeps connections open forever, so it never sees DNS changes (blue/green deployments, failover) |
| **No central configuration** | Base address, headers, timeouts, resilience copied everywhere |

Two correct options:

1. **`IHttpClientFactory`** (recommended in ASP.NET Core): it pools and recycles `HttpMessageHandler` instances (default handler lifetime 2 minutes), solving both problems, and integrates with DI, logging and resilience.
2. **A long-lived `HttpClient` with `SocketsHttpHandler.PooledConnectionLifetime`** set (e.g. 2 minutes): fine for console apps or libraries without DI.

```csharp
// Option 2: static client that respects DNS changes
private static readonly HttpClient Client = new(new SocketsHttpHandler
{
    PooledConnectionLifetime = TimeSpan.FromMinutes(2)
});
```

`HttpClient` instances created by the factory are cheap and **meant to be short-lived**; the expensive handler underneath is pooled. Disposing them is fine.

## 2. `IHttpClientFactory` Basics

The factory is part of `Microsoft.Extensions.Http`, included with ASP.NET Core.

```csharp
builder.Services.AddHttpClient();                                  // basic usage

public class SomeService(IHttpClientFactory factory)
{
    public async Task<string> GetAsync(CancellationToken ct)
    {
        var client = factory.CreateClient();
        return await client.GetStringAsync("https://api.hospitalnetwork.example/health", ct);
    }
}
```

```mermaid
flowchart LR
    S[Your service] -->|CreateClient / typed client| F[IHttpClientFactory]
    F --> C[HttpClient<br/>short-lived]
    C --> H1[DelegatingHandler: auth]
    H1 --> H2[DelegatingHandler: logging]
    H2 --> R[Resilience handler]
    R --> P[Pooled primary handler<br/>SocketsHttpHandler, recycled ~2 min]
    P --> N[(Network)]
```

## 3. Named Clients

Configure once by name; create anywhere by name.

```csharp
builder.Services.AddHttpClient("HospitalNetwork", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["HospitalNetwork:BaseUrl"]!);   // must end with "/"
    client.DefaultRequestHeaders.Accept.Add(new("application/json"));
    client.DefaultRequestHeaders.UserAgent.ParseAdd("ClaimsApi/1.0");
    client.Timeout = TimeSpan.FromSeconds(30);
});

public class HospitalCheck(IHttpClientFactory factory)
{
    public async Task<bool> ExistsAsync(int hospitalId, CancellationToken ct)
    {
        var client = factory.CreateClient("HospitalNetwork");
        using var response = await client.GetAsync($"hospitals/{hospitalId}", ct);
        return response.IsSuccessStatusCode;
    }
}
```

**BaseAddress trailing slash rule:** with `BaseAddress = "https://x.example/v2/"` and a relative URI `hospitals/1` you get `/v2/hospitals/1`. Without the trailing slash (`.../v2`), or with a leading slash (`/hospitals/1`), the `v2` segment is lost.

Downside of named clients: magic strings and you work with raw `HttpClient` everywhere. Typed clients fix both.

## 4. Typed Clients

A typed client is a class that receives a configured `HttpClient` in its constructor and exposes meaningful methods. This is the recommended style.

```csharp
namespace ClaimsApi.Services;

public record NetworkHospital(int HospitalId, string Name, string City, bool IsActive, string NetworkTier);
public record ClaimApprovedNotification(int ClaimId, decimal ApprovedAmount, DateTimeOffset ApprovedAt);

public sealed class HospitalDirectoryClient(HttpClient http, ILogger<HospitalDirectoryClient> logger)
{
    public async Task<NetworkHospital?> GetHospitalAsync(int hospitalId, CancellationToken ct)
    {
        using var response = await http.GetAsync($"hospitals/{hospitalId}", ct);

        if (response.StatusCode == HttpStatusCode.NotFound)
            return null;

        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<NetworkHospital>(ct);
    }

    public async Task<bool> IsActiveMemberAsync(int hospitalId, CancellationToken ct)
        => (await GetHospitalAsync(hospitalId, ct))?.IsActive ?? false;

    public async Task NotifyClaimApprovedAsync(int claimId, decimal amount, CancellationToken ct)
    {
        var body = new ClaimApprovedNotification(claimId, amount, DateTimeOffset.UtcNow);
        using var response = await http.PostAsJsonAsync("claims/approved", body, ct);

        if (!response.IsSuccessStatusCode)
        {
            var problem = await response.Content.ReadAsStringAsync(ct);
            logger.LogWarning("Network notify failed for claim {ClaimId}: {Status} {Body}",
                claimId, (int)response.StatusCode, problem);
            response.EnsureSuccessStatusCode();     // throw HttpRequestException with StatusCode set
        }
    }
}
```

Registration:

```csharp
builder.Services.Configure<HospitalNetworkOptions>(builder.Configuration.GetSection("HospitalNetwork"));

builder.Services.AddHttpClient<HospitalDirectoryClient>((sp, client) =>
{
    var options = sp.GetRequiredService<IOptions<HospitalNetworkOptions>>().Value;
    client.BaseAddress = new Uri(options.BaseUrl);
    client.DefaultRequestHeaders.Accept.Add(new("application/json"));
});

public sealed class HospitalNetworkOptions
{
    public required string BaseUrl { get; set; }      // "https://api.hospitalnetwork.example/v1/"
    public required string ApiKey { get; set; }       // from user secrets / Key Vault
}
```

Using it in claim creation:

```csharp
public async Task<ClaimDto> CreateAsync(CreateClaimRequest req, CancellationToken ct)
{
    if (!await hospitalDirectory.IsActiveMemberAsync(req.HospitalId, ct))
        throw new ValidationException("Hospital is not an active network member.");
    ...
}
```

**Typed client lifetime trap:** typed clients are registered as **transient**. Don't inject a typed client into a **singleton** (e.g. a `BackgroundService`): the singleton holds one `HttpClient` forever and handler rotation never happens (stale DNS). In singletons, inject `IHttpClientFactory` or create a scope per unit of work and resolve the typed client from it (as in the Background Services page).

You can also put an interface on a typed client: `AddHttpClient<IHospitalDirectoryClient, HospitalDirectoryClient>()` — handy for mocking.

## 5. JSON Helper Methods

From `System.Net.Http.Json` (included). They use `JsonSerializerDefaults.Web` (camelCase, case-insensitive) by default.

| Method | Does |
| --- | --- |
| `GetFromJsonAsync<T>(url, ct)` | GET, **throws** on non-success, deserialises |
| `GetFromJsonAsAsyncEnumerable<T>(url, ct)` (.NET 8+) | Streams a JSON array item by item |
| `PostAsJsonAsync(url, value, ct)` | Serialises and POSTs; returns `HttpResponseMessage` (does **not** throw) |
| `PutAsJsonAsync` / `PatchAsJsonAsync` | Same for PUT/PATCH |
| `DeleteFromJsonAsync<T>` | DELETE and read a JSON body |
| `response.Content.ReadFromJsonAsync<T>(ct)` | Deserialise any response |
| `JsonContent.Create(value)` | Build content for `SendAsync` |

```csharp
// Simple and fine when non-success is exceptional
var hospitals = await http.GetFromJsonAsync<List<NetworkHospital>>("hospitals?city=Pune", ct);

// Stream a large list without buffering everything
await foreach (var h in http.GetFromJsonAsAsyncEnumerable<NetworkHospital>("hospitals", ct))
{
    if (h is not null) Console.WriteLine(h.Name);
}
```

`GetFromJsonAsync` gives you no access to status code or headers and throws `HttpRequestException` for 404. When 404 is a normal answer, use `GetAsync` + check status, as in the typed client above.

## 6. Handling Non-Success Status Codes

```csharp
using var response = await http.GetAsync($"hospitals/{id}", ct);

switch (response.StatusCode)
{
    case HttpStatusCode.OK:
        return await response.Content.ReadFromJsonAsync<NetworkHospital>(ct);

    case HttpStatusCode.NotFound:
        return null;                                     // expected: unknown hospital

    case HttpStatusCode.BadRequest or HttpStatusCode.UnprocessableEntity:
        var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>(ct);
        throw new HospitalNetworkException($"Rejected: {problem?.Detail}");

    case HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden:
        throw new HospitalNetworkException("Credentials for hospital network are invalid.");   // alert ops, don't retry

    default:
        response.EnsureSuccessStatusCode();              // 5xx etc. -> HttpRequestException (StatusCode set)
        return null;
}
```

| Response | Typical handling |
| --- | --- |
| 2xx | Deserialise |
| 404 | Often a normal "not found" result |
| 400/422 | Your bug or bad input; read ProblemDetails; don't retry |
| 401/403 | Config/credential problem; don't retry; alert |
| 408, 429, 5xx | Transient; retry with backoff (honour `Retry-After` on 429/503) |
| Exceptions: `HttpRequestException`, `TaskCanceledException`/timeout | Transient network issues; retry |

Map downstream failures to **your** API's errors deliberately. If the hospital network is down while creating a claim, return `503 Service Unavailable` (or accept the claim and verify later), not a raw 500 with the downstream message. Never forward downstream error bodies to your clients verbatim (OWASP API10).

Always dispose `HttpResponseMessage` (`using var response`), and read content before the response is disposed.

## 7. `DelegatingHandler` for Auth Headers and Logging

`DelegatingHandler`s form an outgoing middleware pipeline: each can modify the request and inspect the response.

**API key header:**

```csharp
public sealed class HospitalNetworkApiKeyHandler(IOptions<HospitalNetworkOptions> options) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        request.Headers.Remove("X-Api-Key");
        request.Headers.Add("X-Api-Key", options.Value.ApiKey);
        return base.SendAsync(request, ct);
    }
}
```

**Bearer token with caching (client credentials):**

```csharp
public sealed class NetworkTokenHandler(ITokenProvider tokens) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var token = await tokens.GetAccessTokenAsync(ct);          // cached until near expiry
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await base.SendAsync(request, ct);
    }
}
```

**Logging/correlation:**

```csharp
public sealed class OutgoingLoggingHandler(ILogger<OutgoingLoggingHandler> logger) : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var response = await base.SendAsync(request, ct);
        logger.LogInformation("HTTP {Method} {Uri} -> {Status} in {Elapsed} ms",
            request.Method, request.RequestUri, (int)response.StatusCode, sw.ElapsedMilliseconds);
        return response;
    }
}
```

Registration (handlers must be registered as **transient**; the factory creates them per handler chain):

```csharp
builder.Services.AddTransient<HospitalNetworkApiKeyHandler>();
builder.Services.AddTransient<OutgoingLoggingHandler>();

builder.Services.AddHttpClient<HospitalDirectoryClient>(c => c.BaseAddress = new Uri("https://api.hospitalnetwork.example/v1/"))
    .AddHttpMessageHandler<OutgoingLoggingHandler>()          // outermost
    .AddHttpMessageHandler<HospitalNetworkApiKeyHandler>();   // runs after logging, closer to the network
```

Handlers run in the order added on the way out and reverse on the way back.

Notes:

- The factory already logs request start/end via `System.Net.Http.HttpClient.*` log categories, and .NET 8+ adds richer configurable HTTP logging (`AddExtendedHttpClientLogging` in `Microsoft.Extensions.Http.Diagnostics`). Don't log headers or bodies containing tokens or PII.
- Distributed tracing (`traceparent` header) is propagated automatically by `HttpClient` with OpenTelemetry/`Activity` (see the Health Checks & Observability page).
- Handlers live in their own DI scope (the handler pool), not the request scope. Don't inject scoped services expecting the current request's instance; to forward the caller's token, use `IHttpContextAccessor` carefully, or prefer client-credentials tokens.

## 8. Resilience with `Microsoft.Extensions.Http.Resilience`

Networks fail. The **`Microsoft.Extensions.Http.Resilience`** package (.NET 8+) adds resilience pipelines to `HttpClient`, built on **Polly v8**. It replaces the older `Microsoft.Extensions.Http.Polly` package (Polly v7 style `AddPolicyHandler`).

```bash
dotnet add package Microsoft.Extensions.Http.Resilience
```

### Standard resilience handler

One line gives a sensible, layered pipeline:

```csharp
builder.Services.AddHttpClient<HospitalDirectoryClient>(c => c.BaseAddress = new Uri("https://api.hospitalnetwork.example/v1/"))
    .AddHttpMessageHandler<HospitalNetworkApiKeyHandler>()
    .AddStandardResilienceHandler();
```

| Order (outer → inner) | Strategy | Default |
| --- | --- | --- |
| 1 | **Rate limiter** | Concurrency limit (1000 permits) |
| 2 | **Total request timeout** | 30 s for the whole operation including retries |
| 3 | **Retry** | 3 retries, exponential backoff with **jitter**, base delay 2 s; retries on 408, 429, 5xx, `HttpRequestException`, timeouts; honours `Retry-After` |
| 4 | **Circuit breaker** | Opens if ≥10% failures over a 30 s sampling window (min throughput 100), breaks for 5 s |
| 5 | **Attempt timeout** | 10 s per attempt |

Treat the defaults as a starting point; check the current docs for exact values.

```mermaid
flowchart LR
    A[Request] --> RL[Rate limiter] --> TT[Total timeout 30s] --> RT[Retry x3<br/>exp backoff + jitter] --> CB[Circuit breaker] --> AT[Attempt timeout 10s] --> N[(Hospital network API)]
```

Customise:

```csharp
.AddStandardResilienceHandler(o =>
{
    o.Retry.MaxRetryAttempts = 2;
    o.Retry.Delay = TimeSpan.FromMilliseconds(500);
    o.Retry.BackoffType = DelayBackoffType.Exponential;
    o.Retry.UseJitter = true;
    o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(5);
    o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(20);
    o.CircuitBreaker.SamplingDuration = TimeSpan.FromSeconds(30);   // must be >= 2x attempt timeout
    o.CircuitBreaker.BreakDuration = TimeSpan.FromSeconds(15);
});
```

### Concepts

| Strategy | Problem it solves |
| --- | --- |
| **Retry with exponential backoff** | Transient blips; waits 0.5 s, 1 s, 2 s... rather than hammering |
| **Jitter** | Randomises delays so thousands of clients don't retry in sync (thundering herd) |
| **Timeout** (per attempt, total) | A hanging call shouldn't hold a request thread for 100 s (the `HttpClient` default timeout) |
| **Circuit breaker** | When the dependency is clearly down, fail fast for a while instead of piling up calls; lets it recover |
| **Rate limiter / bulkhead** | Caps concurrent outgoing calls so one slow dependency can't consume all resources |
| **Hedging** (`AddStandardHedgingHandler`) | Sends a parallel attempt if the first is slow; for latency-critical idempotent reads |

### Retries and idempotency

Retrying `GET` is safe. Retrying `POST /claims/approved` could notify the network **twice** if the first attempt actually succeeded but the response was lost. Options:

- Send an **idempotency key** header (`Idempotency-Key: claim-1007-approved`) that the server deduplicates.
- Disable retries for unsafe methods: `o.Retry.DisableForUnsafeHttpMethods()` (available in recent versions of the package).

### Custom pipeline

```csharp
builder.Services.AddHttpClient<HospitalDirectoryClient>()
    .AddResilienceHandler("hospital-network", pipeline =>
    {
        pipeline.AddRetry(new HttpRetryStrategyOptions
        {
            MaxRetryAttempts = 4,
            BackoffType = DelayBackoffType.Exponential,
            UseJitter = true,
            Delay = TimeSpan.FromSeconds(1)
        });
        pipeline.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
        {
            FailureRatio = 0.5,
            SamplingDuration = TimeSpan.FromSeconds(30),
            MinimumThroughput = 10,
            BreakDuration = TimeSpan.FromSeconds(30)
        });
        pipeline.AddTimeout(TimeSpan.FromSeconds(5));
    });
```

When the circuit is open, calls throw `BrokenCircuitException` immediately. Catch it in the service and degrade gracefully (e.g. accept the claim as "network check pending" and verify in a background job).

Don't stack your own retry loop on top of the resilience handler; retries multiply (3 × 3 = 9 attempts).

## 9. Cancellation and Timeouts

- **Always pass the `CancellationToken`** from the incoming request (`HttpContext.RequestAborted`, or the `CancellationToken` action parameter) down to `GetAsync`/`SendAsync`. If the user closes the browser, the downstream call is cancelled too.
- `HttpClient.Timeout` (default **100 seconds**) applies to the whole call including reading the content (unless `HttpCompletionOption.ResponseHeadersRead`). With the resilience handler, prefer its timeouts and leave `HttpClient.Timeout` larger than the total timeout.
- A timeout surfaces as `TaskCanceledException` (with an inner `TimeoutException` in .NET 5+); a caller cancellation is `OperationCanceledException` with your token cancelled. Distinguish them:

```csharp
try
{
    return await http.GetFromJsonAsync<NetworkHospital>($"hospitals/{id}", ct);
}
catch (OperationCanceledException) when (ct.IsCancellationRequested)
{
    throw;                                                    // client went away; let it bubble
}
catch (TaskCanceledException ex) when (ex.InnerException is TimeoutException)
{
    throw new HospitalNetworkException("Hospital network timed out.", ex);
}
```

- For a per-call deadline, link tokens:

```csharp
using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
cts.CancelAfter(TimeSpan.FromSeconds(3));
var hospital = await client.GetHospitalAsync(1, cts.Token);
```

- For large downloads use `HttpCompletionOption.ResponseHeadersRead` and stream the body rather than buffering it.

## 10. Refit (Briefly)

**Refit** generates a typed client from an interface. Less boilerplate, same `IHttpClientFactory` underneath, so handlers and resilience still apply.

```bash
dotnet add package Refit.HttpClientFactory
```

```csharp
public interface IHospitalNetworkApi
{
    [Get("/hospitals/{id}")]
    Task<ApiResponse<NetworkHospital>> GetHospitalAsync(int id, CancellationToken ct = default);

    [Get("/hospitals")]
    Task<List<NetworkHospital>> SearchAsync([Query] string city, CancellationToken ct = default);

    [Post("/claims/approved")]
    Task NotifyApprovedAsync([Body] ClaimApprovedNotification body, CancellationToken ct = default);
}

builder.Services.AddRefitClient<IHospitalNetworkApi>()
    .ConfigureHttpClient(c => c.BaseAddress = new Uri("https://api.hospitalnetwork.example/v1"))
    .AddHttpMessageHandler<HospitalNetworkApiKeyHandler>()
    .AddStandardResilienceHandler();
```

Methods returning `Task<T>` throw `ApiException` on non-success; `ApiResponse<T>` lets you inspect status codes. Alternatives: generate clients from an OpenAPI document with NSwag or Kiota.

## 11. Testing HttpClient Code with a Fake Handler

Don't mock `HttpClient` (its methods aren't virtual). Give it a fake `HttpMessageHandler` instead.

```csharp
public sealed class FakeHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
{
    public List<HttpRequestMessage> Requests { get; } = [];

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Requests.Add(request);
        return Task.FromResult(respond(request));
    }
}
```

```csharp
public class HospitalDirectoryClientTests
{
    private static HospitalDirectoryClient CreateClient(FakeHttpMessageHandler handler) =>
        new(new HttpClient(handler) { BaseAddress = new Uri("https://test.example/v1/") },
            NullLogger<HospitalDirectoryClient>.Instance);

    [Fact]
    public async Task GetHospitalAsync_returns_hospital_on_200()
    {
        var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new NetworkHospital(1, "City Care", "Pune", true, "Gold"))
        });

        var result = await CreateClient(handler).GetHospitalAsync(1, CancellationToken.None);

        Assert.Equal("City Care", result!.Name);
        Assert.Equal("https://test.example/v1/hospitals/1", handler.Requests[0].RequestUri!.ToString());
    }

    [Fact]
    public async Task GetHospitalAsync_returns_null_on_404()
    {
        var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.NotFound));

        Assert.Null(await CreateClient(handler).GetHospitalAsync(99, CancellationToken.None));
    }

    [Fact]
    public async Task GetHospitalAsync_throws_on_500()
    {
        var handler = new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.InternalServerError));

        var ex = await Assert.ThrowsAsync<HttpRequestException>(
            () => CreateClient(handler).GetHospitalAsync(1, CancellationToken.None));
        Assert.Equal(HttpStatusCode.InternalServerError, ex.StatusCode);
    }
}
```

**Other options**

- **Integration tests** of ClaimsApi with `WebApplicationFactory`: replace the primary handler in `ConfigureTestServices`:

```csharp
services.AddHttpClient<HospitalDirectoryClient>()
    .ConfigurePrimaryHttpMessageHandler(() => new FakeHttpMessageHandler(_ =>
        new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new NetworkHospital(1, "City Care", "Pune", true, "Gold")) }));
```

  Or mock the interface (`IHospitalDirectoryClient`) entirely.
- **WireMock.Net** runs a real local HTTP server with stubbed responses — good for testing resilience (return 503 twice, then 200, and assert three requests).
- Libraries like `RichardSzalay.MockHttp` provide a fluent fake handler.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Creating and disposing `HttpClient` per call causes socket exhaustion; a single static client without `PooledConnectionLifetime` ignores DNS changes.
- `IHttpClientFactory` pools and recycles handlers; created `HttpClient`s are cheap and short-lived.
- Prefer typed clients: configured once, testable, intention-revealing methods. Don't capture them in singletons.
- `GetFromJsonAsync` throws on non-success; use `GetAsync` + status checks when 404 etc. are normal outcomes.
- Classify downstream failures: 4xx (don't retry), 408/429/5xx/network (retry), and map them to your own API errors.
- `DelegatingHandler`s add cross-cutting behaviour (auth, logging); register them transient.
- `AddStandardResilienceHandler()` (.NET 8+, Polly v8) gives rate limiting, total timeout, retry with jittered backoff, circuit breaker and attempt timeout.
- Only retry idempotent operations, or use idempotency keys.
- Pass `CancellationToken` everywhere; know the 100 s default `HttpClient.Timeout`.
- Test with a fake `HttpMessageHandler`, not by mocking `HttpClient`.

**Cheat sheet**

```csharp
builder.Services.AddTransient<HospitalNetworkApiKeyHandler>();
builder.Services.AddHttpClient<HospitalDirectoryClient>(c =>
    {
        c.BaseAddress = new Uri("https://api.hospitalnetwork.example/v1/");   // trailing slash
        c.DefaultRequestHeaders.Accept.Add(new("application/json"));
    })
    .AddHttpMessageHandler<HospitalNetworkApiKeyHandler>()
    .AddStandardResilienceHandler(o => o.Retry.MaxRetryAttempts = 2);

// In the typed client
using var res = await http.GetAsync($"hospitals/{id}", ct);
if (res.StatusCode == HttpStatusCode.NotFound) return null;
res.EnsureSuccessStatusCode();
return await res.Content.ReadFromJsonAsync<NetworkHospital>(ct);

await http.GetFromJsonAsync<List<NetworkHospital>>("hospitals", ct);   // throws on non-2xx
await http.PostAsJsonAsync("claims/approved", body, ct);                // returns response

// Handler
protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct)
{ r.Headers.Add("X-Api-Key", key); return base.SendAsync(r, ct); }

// Test
new HttpClient(new FakeHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK))) { BaseAddress = ... };
```

**Checklist**

- [ ] Explain socket exhaustion and the stale DNS problem
- [ ] Register and use a named client and a typed `HospitalDirectoryClient`
- [ ] Use `GetFromJsonAsync`, `PostAsJsonAsync` and `ReadFromJsonAsync` appropriately
- [ ] Handle 404, 4xx and 5xx responses deliberately and map them to your API's errors
- [ ] Write `DelegatingHandler`s for an API key and logging, in the right order
- [ ] Add the standard resilience handler and tune retry, timeout and circuit breaker
- [ ] Make retried POSTs safe with idempotency keys
- [ ] Propagate cancellation and distinguish timeouts from client cancellation
- [ ] Unit-test a typed client with a fake `HttpMessageHandler`

**Interview questions (short answers)**

1. **Why not create a new `HttpClient` per request?** Each disposal leaves sockets in TIME_WAIT, causing socket exhaustion under load, and there's no connection reuse.
2. **Why not one static `HttpClient` forever?** Its pooled connections never refresh, so it misses DNS changes, unless you set `SocketsHttpHandler.PooledConnectionLifetime`.
3. **What does `IHttpClientFactory` do?** Manages pooled, periodically recycled message handlers, central configuration, handler pipelines and logging for `HttpClient`s.
4. **Named vs typed clients?** Named clients are configured by string name and used as raw `HttpClient`; typed clients wrap a configured `HttpClient` in a class with domain methods and are injected directly.
5. **What lifetime do typed clients have, and what's the trap?** Transient; injecting one into a singleton captures one `HttpClient` forever and defeats handler rotation.
6. **Does `GetFromJsonAsync` throw on 404?** Yes, it throws `HttpRequestException` for any non-success status.
7. **What is a `DelegatingHandler`?** A handler in the outgoing HttpClient pipeline that can modify requests and responses, used for auth headers, logging, correlation.
8. **What does `AddStandardResilienceHandler` add?** A rate limiter, total timeout, retries with exponential backoff and jitter, a circuit breaker and a per-attempt timeout, built on Polly v8.
9. **Why add jitter to retries?** To spread retries out so many clients don't retry at the same moment and overload the recovering service.
10. **What is a circuit breaker?** It stops calling a failing dependency for a period after failures exceed a threshold, failing fast and giving it time to recover.
11. **Which requests are safe to retry?** Idempotent ones (GET, PUT, DELETE by design); POST only with an idempotency key.
12. **What is the default `HttpClient.Timeout`?** 100 seconds.
13. **How do you distinguish a timeout from a client cancellation?** Check whether your own token is cancelled; a timeout throws `TaskCanceledException` with an inner `TimeoutException` while your token isn't cancelled.
14. **What is Refit?** A library that generates HttpClient-based typed clients from annotated interfaces, integrating with `IHttpClientFactory`.
15. **How do you unit-test code that uses `HttpClient`?** Construct `HttpClient` with a fake `HttpMessageHandler` returning canned responses, and assert on the requests it received.
