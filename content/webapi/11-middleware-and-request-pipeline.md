# Middleware & the Request Pipeline

How every HTTP request flows through ASP.NET Core: what middleware is, how `Use`, `Run`, `Map` and `UseWhen` build the pipeline, the recommended order of built-in middleware and why it matters, three ways to write custom middleware, a request-timing and correlation-id middleware for ClaimsApi, short-circuiting, and when to use filters instead.

## 1. What Middleware Is

Middleware is a component in a chain that handles an HTTP request. Each component can:

1. Do work **before** the next component (inspect/modify the request, start a timer).
2. Call the **next** component, or **short-circuit** by not calling it (return a response immediately).
3. Do work **after** the next component returns (inspect the response, log, add headers if not started).

Technically, middleware is a `RequestDelegate` (`Task (HttpContext context)`) wrapped around the next `RequestDelegate`. The whole chain is built once at startup from the `app.Use...` calls in `Program.cs`, in the order you write them.

```mermaid
flowchart LR
    Client(["Client"]) -->|request| M1["Exception handler"]
    M1 --> M2["HTTPS redirection"]
    M2 --> M3["Routing"]
    M3 --> M4["Authentication"]
    M4 --> M5["Authorization"]
    M5 --> E["Endpoint<br/>(controller / minimal handler)"]
    E -.->|response| M5
    M5 -.-> M4
    M4 -.-> M3
    M3 -.-> M2
    M2 -.-> M1
    M1 -.->|response| Client
```

The request goes in through the components in order; the response comes back out in **reverse** order. That is why the exception handler is first: it wraps everything after it, so it can catch exceptions thrown anywhere downstream.

## 2. Use, Run, Map and UseWhen

### 2.1 Use: middleware that calls next

```csharp
app.Use(async (context, next) =>
{
    Console.WriteLine($"Before: {context.Request.Method} {context.Request.Path}");
    await next(context);                         // pass to the next component
    Console.WriteLine($"After: {context.Response.StatusCode}");
});
```

(`next(context)` is the newer overload that avoids an allocation; `await next()` also works.)

### 2.2 Run: terminal middleware

`Run` never calls next. Anything registered after it is unreachable.

```csharp
app.Run(async context => await context.Response.WriteAsync("End of pipeline"));
```

### 2.3 Map: branch by path prefix

```csharp
app.Map("/health-legacy", branch =>
{
    branch.Run(async ctx => await ctx.Response.WriteAsync("OK"));
});
```

A request to `/health-legacy` (or `/health-legacy/anything`) goes into the branch and **never returns** to the main pipeline. `MapWhen(predicate, ...)` branches on any condition.

### 2.4 UseWhen: conditional branch that rejoins

```csharp
// Only API calls get the extra header logging; then they continue down the main pipeline
app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments("/api"), branch =>
{
    branch.Use(async (ctx, next) =>
    {
        ctx.Response.Headers["X-Api-Version"] = "1.0";
        await next(ctx);
    });
});
```

| Method | Calls next? | Branches? | Rejoins main pipeline? |
| --- | --- | --- | --- |
| `Use` | Usually | No | n/a |
| `Run` | Never (terminal) | No | n/a |
| `Map` | n/a | By path prefix | No |
| `MapWhen` | n/a | By predicate | No |
| `UseWhen` | n/a | By predicate | **Yes** (unless the branch short-circuits) |

Do not confuse `app.Map(...)` (pipeline branching, `IApplicationBuilder`) with `app.MapGet(...)` / `app.MapControllers()` (endpoint routing).

## 3. The Recommended Order and Why It Matters

```csharp
var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
else
{
    app.UseExceptionHandler();        // 1. catch everything downstream (ProblemDetails / IExceptionHandler)
    app.UseHsts();                    // 2. Strict-Transport-Security header (not in dev)
}

app.UseHttpsRedirection();            // 3. redirect http -> https
app.UseStaticFiles();                 // 4. serve wwwroot files, short-circuit (or app.MapStaticAssets() in .NET 9+)
app.UseRouting();                     // 5. choose the endpoint (implicit if omitted)
app.UseCors("ClaimsUi");              // 6. CORS after routing, before auth
app.UseRateLimiter();                 // 7. reject excess traffic early (after routing for endpoint policies)
app.UseAuthentication();              // 8. who are you? sets HttpContext.User
app.UseAuthorization();               // 9. are you allowed? needs User + endpoint metadata
app.UseOutputCache();                 // 10. after auth so cached responses respect authorization
app.UseMiddleware<RequestTimingMiddleware>();  // custom middleware: usually here, or near the top for timing everything

app.MapControllers();                 // 11. endpoints execute at the end
app.MapClaimEndpoints();

app.Run();
```

| Order | Middleware | Why here |
| --- | --- | --- |
| 1 | Exception handler | Must wrap everything to catch any exception and produce a ProblemDetails response |
| 2 | HSTS | Adds header to all responses; production only |
| 3 | HTTPS redirection | Redirect before doing any work on an insecure request |
| 4 | Static files | Serve files cheaply without routing/auth (put after auth only if files need protecting) |
| 5 | Routing | Matches the endpoint so later middleware can read its metadata (`[Authorize]`, CORS policy, rate limit policy) |
| 6 | CORS | Must run before auth so preflight `OPTIONS` requests are answered; needs endpoint metadata |
| 7 | Rate limiter | Reject floods before expensive auth/DB work; after routing to use per-endpoint policies |
| 8 | Authentication | Populates `HttpContext.User` |
| 9 | Authorization | Needs both the user (8) and the endpoint's policies (5) |
| 10 | Output cache | After authorization so a cached response is not served to an unauthorised caller |
| 11 | Endpoints | The actual controller action / handler |

**What goes wrong with the wrong order**

- `UseAuthorization()` before `UseAuthentication()`: the user is always anonymous, every `[Authorize]` endpoint returns `401`.
- Exception handler after other middleware: exceptions thrown earlier produce a raw `500` or a dropped connection.
- CORS after authentication: browser preflight requests (no credentials) get `401` and the browser blocks the real call.
- Custom middleware that reads endpoint metadata (`context.GetEndpoint()`) placed before routing: the endpoint is `null`.

`WebApplication` adds routing and endpoint middleware automatically if you do not call `UseRouting()`/`UseEndpoints()`, and it wraps your pipeline so that `Map*` endpoints run at the end. Call `UseRouting()` explicitly when you need middleware to run after routing in a specific position.

## 4. Writing Custom Middleware

### 4.1 Inline (lambda)

Good for small, app-specific logic.

```csharp
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    await next(context);
});
```

### 4.2 Convention-based class

No interface. Needs a constructor taking `RequestDelegate` and a public `Invoke`/`InvokeAsync(HttpContext, ...)` method.

```csharp
public class SecurityHeadersMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        context.Response.OnStarting(() =>
        {
            context.Response.Headers["X-Content-Type-Options"] = "nosniff";
            context.Response.Headers["X-Frame-Options"] = "DENY";
            return Task.CompletedTask;
        });
        await next(context);
    }
}

app.UseMiddleware<SecurityHeadersMiddleware>();
```

- Created **once** at startup: effectively a singleton. Constructor parameters must be singletons.
- Scoped services go into `InvokeAsync` parameters; they are resolved per request.

### 4.3 IMiddleware (factory-based)

```csharp
public class ClaimsAuditMiddleware(IClaimAuditLog audit) : IMiddleware   // scoped dep in ctor is fine
{
    public async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        await next(context);
        if (context.Request.Path.StartsWithSegments("/api/claims") && HttpMethods.IsPost(context.Request.Method))
            await audit.RecordAsync(context.Request.Path, context.Response.StatusCode);
    }
}

builder.Services.AddScoped<ClaimsAuditMiddleware>();     // must be registered!
app.UseMiddleware<ClaimsAuditMiddleware>();
```

| | Inline | Convention-based | `IMiddleware` |
| --- | --- | --- | --- |
| Registration in DI | No | No | **Yes** (any lifetime) |
| Instance | One delegate | One per app | Per request (if scoped/transient) |
| Scoped deps | Resolve from `context.RequestServices` | `InvokeAsync` parameters | Constructor |
| Testability | Low | Good | Good, strongly typed |
| Use for | Tiny one-offs | Most reusable middleware | When you want DI-managed lifetime |

### 4.4 Extension method for a clean Program.cs

```csharp
public static class MiddlewareExtensions
{
    public static IApplicationBuilder UseRequestTiming(this IApplicationBuilder app)
        => app.UseMiddleware<RequestTimingMiddleware>();
}
```

## 5. ClaimsApi: Request Timing + Correlation Id Middleware

Goal: every request gets a correlation id (from the incoming `X-Correlation-Id` header or a new one), it is returned in the response, attached to every log line, and the request's duration is logged and returned as a header.

```csharp
// Middleware/RequestTimingMiddleware.cs
using System.Diagnostics;

namespace ClaimsApi.Middleware;

public sealed class RequestTimingMiddleware(RequestDelegate next, ILogger<RequestTimingMiddleware> logger)
{
    public const string CorrelationHeader = "X-Correlation-Id";

    public async Task InvokeAsync(HttpContext context)
    {
        // 1. Correlation id: reuse the caller's, otherwise create one
        var correlationId = context.Request.Headers.TryGetValue(CorrelationHeader, out var values)
                            && !string.IsNullOrWhiteSpace(values)
            ? values.ToString()
            : Guid.NewGuid().ToString("N");

        context.TraceIdentifier = correlationId;                       // shows in ProblemDetails/logs
        context.Items[CorrelationHeader] = correlationId;              // available to downstream code

        var start = Stopwatch.GetTimestamp();

        // 2. Headers must be set before the response starts
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[CorrelationHeader] = correlationId;
            context.Response.Headers["X-Response-Time-ms"] =
                Stopwatch.GetElapsedTime(start).TotalMilliseconds.ToString("F0");
            return Task.CompletedTask;
        });

        // 3. Every log line inside this request carries CorrelationId
        using (logger.BeginScope(new Dictionary<string, object> { ["CorrelationId"] = correlationId }))
        {
            try
            {
                await next(context);
            }
            finally
            {
                var elapsed = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
                var level = elapsed > 1000 ? LogLevel.Warning : LogLevel.Information;
                logger.Log(level, "HTTP {Method} {Path} responded {StatusCode} in {Elapsed:F0} ms",
                    context.Request.Method, context.Request.Path, context.Response.StatusCode, elapsed);
            }
        }
    }
}
```

```csharp
// Program.cs - early, so the timing covers almost everything and errors carry the id
app.UseExceptionHandler();
app.UseMiddleware<RequestTimingMiddleware>();
app.UseHttpsRedirection();
// ...
```

```http
GET /api/claims/1001
X-Correlation-Id: abc123

HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
X-Correlation-Id: abc123
X-Response-Time-ms: 4

{"claimId":1001,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-05-10","amount":45000,"approvedAmount":40000,"status":"Settled"}
```

```text
info: ClaimsApi.Middleware.RequestTimingMiddleware[0]
      => CorrelationId:abc123
      HTTP GET /api/claims/1001 responded 200 in 4 ms
```

**Why `OnStarting`?** Once the first byte of the body is written, headers are sent and `Response.Headers` becomes read-only (`InvalidOperationException: Headers are read-only, response has already started`). `OnStarting` runs just before headers go out. Check `context.Response.HasStarted` if you modify the response after `next`.

In production you often combine this with OpenTelemetry/W3C `traceparent`, which already propagates a trace id; see the logging and observability pages.

## 6. Short-Circuiting

Middleware short-circuits by writing a response and **not** calling `next`.

```csharp
// Maintenance mode: reject all API traffic with 503
app.Use(async (context, next) =>
{
    var settings = context.RequestServices.GetRequiredService<IOptionsMonitor<MaintenanceSettings>>().CurrentValue;
    if (settings.Enabled && context.Request.Path.StartsWithSegments("/api"))
    {
        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        context.Response.Headers.RetryAfter = "120";
        await context.Response.WriteAsJsonAsync(new { title = "ClaimsApi is under maintenance" });
        return;                                    // short-circuit: next() is not called
    }
    await next(context);
});
```

Built-in middleware short-circuits all the time: static files (file found), HTTPS redirection (redirect), CORS (preflight), rate limiter (`429`), authorization (`401`/`403`), output cache (cache hit).

**Endpoint short-circuit (.NET 8+):** `app.MapGet("/ping", () => "pong").ShortCircuit();` runs the endpoint immediately after routing, skipping the rest of the middleware (auth, CORS, etc.). Useful for health probes and `robots.txt`. `app.MapShortCircuit(404, "wp-admin", "phpmyadmin")` returns a status for junk paths cheaply.

**Rule:** never call `next` after writing to the response body, and never write to the body after calling `next` if a downstream component already started the response.

## 7. Middleware vs Filters

Filters run **inside** the endpoint (MVC action invoker or minimal API endpoint), after routing and model binding, so they know about the action, its arguments and its result. Middleware sees only `HttpContext`.

```mermaid
flowchart LR
    MW["Middleware pipeline"] --> R["Routing"] --> AuthZ["Authorization"] --> F["Filter pipeline<br/>(MVC filters or endpoint filters)"] --> A["Action / handler"]
```

**MVC filter types (in order):** authorization filters, resource filters, (model binding), action filters, exception filters, result filters.

```csharp
// Action filter: log arguments of claim actions
public class LogClaimArgumentsFilter(ILogger<LogClaimArgumentsFilter> logger) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        logger.LogInformation("Action {Action} args {@Args}", context.ActionDescriptor.DisplayName, context.ActionArguments);
        var executed = await next();
        if (executed.Exception is null)
            logger.LogInformation("Action result: {Result}", executed.Result?.GetType().Name);
    }
}

builder.Services.AddControllers(o => o.Filters.Add<LogClaimArgumentsFilter>());   // global
// or [ServiceFilter(typeof(LogClaimArgumentsFilter))] on a controller/action
```

```csharp
// Endpoint filter (minimal APIs, .NET 7+): reject non-positive ids before the handler runs
group.MapGet("/{id:int}", GetClaim)
     .AddEndpointFilter(async (ctx, next) =>
     {
         var id = ctx.GetArgument<int>(0);
         if (id <= 0) return TypedResults.Problem(statusCode: 400, detail: "Id must be positive.");
         return await next(ctx);
     });
```

| Aspect | Middleware | MVC filters | Endpoint filters |
| --- | --- | --- | --- |
| Applies to | Every request (or a branch) | Controller actions | Minimal API endpoints/groups |
| Runs | Before/after routing, around everything | After routing + authorization, around the action | Around the handler, after binding |
| Sees | `HttpContext` only | Action descriptor, `ActionArguments`, `ModelState`, `IActionResult` | Handler arguments (`GetArgument<T>`), handler result |
| Scope | Global / path-based | Global, controller, action | Endpoint, group |
| Typical uses | Exception handling, CORS, auth, logging, correlation ids, compression, rate limiting | Validation, transaction per action, auditing with arguments, result shaping | Validation, argument checks, per-endpoint logging |
| Works for non-MVC requests (static files, 404s) | Yes | No | No |

**Rule of thumb:** if the concern is about HTTP in general (every request, regardless of which endpoint), use middleware. If it needs to know the action, its arguments or model state, use a filter.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Middleware forms a chain; requests flow in in registration order and responses flow back in reverse.
- `Use` calls next, `Run` is terminal, `Map`/`MapWhen` branch permanently, `UseWhen` branches and rejoins.
- Order: exception handler, HSTS, HTTPS redirection, static files, routing, CORS, rate limiter, authentication, authorization, output cache, endpoints.
- Authentication must come before authorization; CORS before auth; exception handler first.
- Convention-based middleware is a singleton: scoped services go into `InvokeAsync` parameters. `IMiddleware` is resolved from DI per request and must be registered.
- Set response headers before the response starts (`OnStarting`, `HasStarted`).
- Short-circuit by not calling `next`; `.ShortCircuit()` (.NET 8+) skips the rest of the pipeline for an endpoint.
- Filters run inside the endpoint and see action arguments and results; middleware sees only `HttpContext`.

**Cheat sheet**

```csharp
app.Use(async (ctx, next) => { /* before */ await next(ctx); /* after */ });
app.Run(async ctx => await ctx.Response.WriteAsync("terminal"));
app.Map("/legacy", b => b.Run(async ctx => await ctx.Response.WriteAsync("branch")));
app.UseWhen(ctx => ctx.Request.Path.StartsWithSegments("/api"), b => b.Use(async (c, n) => await n(c)));

public class MyMiddleware(RequestDelegate next)               // convention-based
{ public async Task InvokeAsync(HttpContext ctx, IScopedDep dep) => await next(ctx); }
app.UseMiddleware<MyMiddleware>();

public class MyFactoryMiddleware(IScopedDep dep) : IMiddleware   // DI-activated
{ public Task InvokeAsync(HttpContext ctx, RequestDelegate next) => next(ctx); }
builder.Services.AddScoped<MyFactoryMiddleware>();

ctx.Response.OnStarting(() => { ctx.Response.Headers["X-Id"] = "1"; return Task.CompletedTask; });

app.UseExceptionHandler(); app.UseHsts(); app.UseHttpsRedirection(); app.UseStaticFiles();
app.UseRouting(); app.UseCors(); app.UseRateLimiter(); app.UseAuthentication(); app.UseAuthorization();
app.UseOutputCache(); app.MapControllers();
```

**Checklist**

- [ ] Draw the request/response flow through middleware from memory
- [ ] Explain the difference between `Use`, `Run`, `Map` and `UseWhen`
- [ ] Write the recommended middleware order and justify each position
- [ ] Write convention-based middleware with a scoped dependency in `InvokeAsync`
- [ ] Write and register an `IMiddleware` implementation
- [ ] Implement the correlation-id + timing middleware and see the headers in a response
- [ ] Short-circuit a request with a `503`
- [ ] Decide between middleware, an action filter and an endpoint filter for a given concern

**Interview questions (short answers)**

1. **What is middleware?** A component in the request pipeline that can handle a request, call the next component, and act on the response.
2. **What does `next` do?** Invokes the next middleware; not calling it short-circuits the pipeline.
3. **`Use` vs `Run`?** `Use` can call next; `Run` is terminal and never does.
4. **`Map` vs `UseWhen`?** `Map` branches by path and never rejoins; `UseWhen` branches by predicate and rejoins the main pipeline.
5. **Why does order matter?** Each component wraps the ones after it; e.g. authentication must set the user before authorization checks it.
6. **Why is the exception handler first?** It must wrap the whole pipeline to catch exceptions from any later component.
7. **Why does CORS come before authentication?** Preflight `OPTIONS` requests carry no credentials and must be answered without being rejected as `401`.
8. **Convention-based middleware vs `IMiddleware`?** Convention-based is created once (singleton-like), scoped deps go in `InvokeAsync`; `IMiddleware` is activated from DI per request and must be registered.
9. **How do you inject a scoped service into convention-based middleware?** As a parameter of `InvokeAsync`, not the constructor.
10. **Why can't you set headers after the response has started?** They have already been sent to the client; use `Response.OnStarting` or check `HasStarted`.
11. **What is short-circuiting?** Returning a response without calling the rest of the pipeline, e.g. static files, auth failures, rate limits.
12. **Middleware vs filters?** Middleware runs for every request with only `HttpContext`; filters run inside MVC/endpoint execution with access to action arguments and results.
13. **What is an endpoint filter?** (.NET 7+) A filter for minimal API endpoints or groups, added with `AddEndpointFilter`, that can inspect arguments and results.
14. **What happens if `UseAuthorization` runs before `UseAuthentication`?** The user is never authenticated at authorization time, so protected endpoints return `401`.
15. **What does `UseRouting` do?** Matches the request to an endpoint and stores it on `HttpContext` so later middleware can read endpoint metadata.
