# Error Handling

How ClaimsApi turns failures into consistent, safe HTTP responses: what happens on an unhandled exception, the developer exception page, `UseExceptionHandler`, ProblemDetails (RFC 9457), a global `IExceptionHandler` that maps custom exceptions to status codes, `UseStatusCodePages`, and when to use a `Result<T>` instead of exceptions.

## 1. What Happens on an Unhandled Exception

If code in a controller, service or EF Core throws and nothing catches it:

1. The exception bubbles up through every middleware.
2. If no middleware handles it, the server (Kestrel) logs it and returns an empty **500 Internal Server Error**. If the response had already started (headers sent), the connection is aborted instead.
3. The client gets no useful body, and nothing tells them how to report the problem.

In **Development**, `WebApplication` automatically adds the **developer exception page** middleware, so you see the exception, stack trace, headers and route values. For API clients that send `Accept: application/json`, recent versions return the details as plain text or ProblemDetails rather than HTML.

```mermaid
flowchart LR
    A[Request] --> B[UseExceptionHandler]
    B --> C[UseAuthentication / UseAuthorization]
    C --> D[Controller / endpoint]
    D --> E[ClaimService]
    E --> F[(ClaimsDbContext)]
    F -- throws --> E -- propagates --> D --> C --> B
    B -- ProblemDetails 4xx/5xx --> G[Response]
```

**Goals for production error handling**

- Every error returns the same machine-readable shape (ProblemDetails).
- Correct status codes: 404 for missing claims, 409/422 for rule violations, 500 only for real bugs.
- No stack traces, SQL, connection strings or internal type names in the response.
- Every 500 is logged with enough context, and the response carries a `traceId` the client can quote.

## 2. Developer Exception Page vs UseExceptionHandler

| Middleware | Environment | What it does |
| --- | --- | --- |
| `UseDeveloperExceptionPage()` | Development only (added automatically by `WebApplication` in Development) | Shows full exception details. Never enable in production |
| `UseExceptionHandler(...)` | Production (and usually all environments) | Catches the exception, logs it, clears the response and re-executes a handler path or runs exception handlers |

```csharp
var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/error");   // re-executes the pipeline for /error
    app.UseHsts();
}
```

The old style used a dedicated endpoint that reads the exception from `IExceptionHandlerFeature`:

```csharp
app.Map("/error", (HttpContext http) =>
{
    var feature = http.Features.Get<IExceptionHandlerFeature>();
    return Results.Problem(title: "An unexpected error occurred.", statusCode: 500);
}).ExcludeFromDescription();
```

Since .NET 7/8 the cleaner approach is `AddProblemDetails()` + `IExceptionHandler` + `UseExceptionHandler()` with no path, shown below.

**Place `UseExceptionHandler` first** (or very early) in the pipeline so it wraps everything after it.

## 3. ProblemDetails (RFC 9457)

**ProblemDetails** is the standard JSON format for HTTP API errors, defined in RFC 7807 and updated by **RFC 9457**. Content type: `application/problem+json`.

| Member | Meaning |
| --- | --- |
| `type` | A URI identifying the problem type (defaults to a link to the HTTP status in RFC 9110) |
| `title` | Short, human-readable summary of the problem type |
| `status` | The HTTP status code |
| `detail` | Explanation specific to this occurrence |
| `instance` | URI of this occurrence (often the request path) |
| extensions | Any extra members, e.g. `traceId`, `errors`, `errorCode` |

**Turning it on**

```csharp
builder.Services.AddProblemDetails(options =>
{
    options.CustomizeProblemDetails = context =>
    {
        context.ProblemDetails.Instance =
            $"{context.HttpContext.Request.Method} {context.HttpContext.Request.Path}";
        // traceId is added by the default writer; add more extensions here if needed
    };
});
```

`AddProblemDetails()` registers `IProblemDetailsService`. After that, these produce ProblemDetails bodies automatically:

- `UseExceptionHandler()` for unhandled exceptions.
- `UseStatusCodePages()` for empty error responses (e.g. a bare `NotFound()`).
- `Results.Problem(...)`, `TypedResults.Problem(...)`, `ControllerBase.Problem(...)`, `ValidationProblem(...)`.
- `[ApiController]` client-error results (`NotFound()`, `BadRequest()` with no body get a ProblemDetails body).

**Sample**

```http
GET /api/claims/9999

HTTP/1.1 404 Not Found
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.5",
  "title": "Not Found",
  "status": 404,
  "detail": "Claim 9999 was not found.",
  "instance": "GET /api/claims/9999",
  "traceId": "00-8b0e4c2f1a7d4e90b3c5d6e7f8091a2b-4c5d6e7f8091a2b3-00"
}
```

## 4. Custom Exceptions

Define a small set of exceptions that carry **meaning**, not HTTP details. The service throws them; one central handler maps them to status codes.

```csharp
namespace ClaimsApi.Services;

public abstract class ClaimsApiException(string message) : Exception(message);

public sealed class NotFoundException(string message) : ClaimsApiException(message);

/// <summary>A domain rule was violated (e.g. ApprovedAmount > Amount).</summary>
public sealed class BusinessRuleException(string message, string? errorCode = null) : ClaimsApiException(message)
{
    public string? ErrorCode { get; } = errorCode;
}

/// <summary>The request conflicts with the current state (e.g. claim already settled).</summary>
public sealed class ConflictException(string message) : ClaimsApiException(message);
```

Used in `ClaimService`:

```csharp
public async Task<ClaimDto> RejectAsync(int id, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct)
        ?? throw new NotFoundException($"Claim {id} was not found.");

    if (claim.Status != ClaimStatus.Pending)
        throw new ConflictException($"Claim {id} is {claim.Status}; only Pending claims can be rejected.");

    claim.Status = ClaimStatus.Rejected;
    claim.ApprovedAmount = 0;
    await db.SaveChangesAsync(ct);
    return claim.ToDto();
}
```

## 5. IExceptionHandler and a GlobalExceptionHandler (.NET 8+)

`IExceptionHandler` lets you plug exception-to-response logic into `UseExceptionHandler` as a DI service. Handlers run in registration order; the first to return `true` wins. If none handle it, the middleware falls back to a generic 500 ProblemDetails.

```csharp
namespace ClaimsApi.Middleware;

using ClaimsApi.Services;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

public sealed class GlobalExceptionHandler(
    IProblemDetailsService problemDetailsService,
    ILogger<GlobalExceptionHandler> logger,
    IHostEnvironment env) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(
        HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        var (status, title) = exception switch
        {
            NotFoundException       => (StatusCodes.Status404NotFound, "Resource not found"),
            BusinessRuleException   => (StatusCodes.Status422UnprocessableEntity, "Business rule violated"),
            ConflictException       => (StatusCodes.Status409Conflict, "Conflict"),
            DbUpdateConcurrencyException => (StatusCodes.Status409Conflict, "The record was modified by someone else"),
            OperationCanceledException when httpContext.RequestAborted.IsCancellationRequested
                                    => (499, "Client closed request"),
            _                       => (StatusCodes.Status500InternalServerError, "An unexpected error occurred")
        };

        if (status >= 500)
            logger.LogError(exception, "Unhandled exception for {Method} {Path}",
                httpContext.Request.Method, httpContext.Request.Path);
        else
            logger.LogInformation("Request failed with {StatusCode}: {Message}", status, exception.Message);

        var problem = new ProblemDetails
        {
            Status = status,
            Title = title,
            // Our own exception messages are written for clients; anything else is hidden
            Detail = exception is ClaimsApiException || env.IsDevelopment()
                ? exception.Message
                : "Please contact support and quote the traceId.",
        };

        if (exception is BusinessRuleException { ErrorCode: { } code })
            problem.Extensions["errorCode"] = code;

        httpContext.Response.StatusCode = status;

        return await problemDetailsService.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            ProblemDetails = problem,
            Exception = exception
        });
    }
}
```

**Registration and pipeline**

```csharp
// Program.cs
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();

var app = builder.Build();

app.UseExceptionHandler();      // no path: uses IExceptionHandler + IProblemDetailsService
app.UseStatusCodePages();       // ProblemDetails for empty 4xx/5xx responses

app.UseHttpsRedirection();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.Run();
```

Notes:

- `IExceptionHandler` implementations are registered as **singletons**. Don't inject scoped services (like `ClaimsDbContext`) into the constructor; resolve from `httpContext.RequestServices` if you really need them.
- You can register several handlers (for example a `ValidationExceptionHandler` for FluentValidation's `ValidationException`, then the global one).
- In .NET 10, the exception handler middleware no longer writes its own error log for exceptions that an `IExceptionHandler` reports as handled (configurable through `ExceptionHandlerOptions.SuppressDiagnosticsCallback`), so log inside your handler as above. Check the behaviour for your exact version.
- With `AddProblemDetails()`, `UseDeveloperExceptionPage` in Development also returns ProblemDetails-style output for JSON clients.

**Responses**

```http
POST /api/claims/1001/reject

HTTP/1.1 409 Conflict
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.10",
  "title": "Conflict",
  "status": 409,
  "detail": "Claim 1001 is Settled; only Pending claims can be rejected.",
  "traceId": "00-2f6c...-00"
}
```

```http
GET /api/claims/1002   (database is down)

HTTP/1.1 500 Internal Server Error
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.6.1",
  "title": "An unexpected error occurred",
  "status": 500,
  "detail": "Please contact support and quote the traceId.",
  "traceId": "00-a41b...-00"
}
```

**Middleware alternative.** Before .NET 8, teams wrote a custom middleware with `try { await next(context); } catch (Exception ex) { ... }`. It still works, but `IExceptionHandler` integrates with the built-in middleware, ProblemDetails and diagnostics, so prefer it.

## 6. UseStatusCodePages

Some errors are produced without an exception and without a body: an unmatched route (404), a `405 Method Not Allowed`, a `401` from authentication, or `return NotFound();` in a minimal API. `UseStatusCodePages()` fills in a body for any 400–599 response that has **no body yet**.

```csharp
app.UseStatusCodePages();                       // with AddProblemDetails(): ProblemDetails body
// app.UseStatusCodePagesWithReExecute("/error/{0}");   // re-run the pipeline for a custom page
```

```http
DELETE /api/hospitals

HTTP/1.1 405 Method Not Allowed
Content-Type: application/problem+json

{ "type": "https://tools.ietf.org/html/rfc9110#section-15.5.6", "title": "Method Not Allowed", "status": 405, "traceId": "00-..." }
```

## 7. Exceptions vs the Result Pattern

Exceptions are for **exceptional** situations. "Claim not found" or "claim is not Pending" are expected outcomes in an API, so some teams model them as return values instead.

### A simple Result&lt;T&gt;

```csharp
namespace ClaimsApi.Services;

public enum ErrorType { NotFound, Validation, Conflict, BusinessRule }

public sealed record Error(ErrorType Type, string Message);

public sealed class Result<T>
{
    public T? Value { get; }
    public Error? Error { get; }
    public bool IsSuccess => Error is null;

    private Result(T value) => Value = value;
    private Result(Error error) => Error = error;

    public static Result<T> Success(T value) => new(value);
    public static Result<T> Failure(Error error) => new(error);

    public static implicit operator Result<T>(T value) => Success(value);
    public static implicit operator Result<T>(Error error) => Failure(error);
}
```

**Service**

```csharp
public async Task<Result<ClaimDto>> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null)
        return new Error(ErrorType.NotFound, $"Claim {id} was not found.");

    if (claim.Status != ClaimStatus.Pending)
        return new Error(ErrorType.Conflict, $"Claim {id} is {claim.Status}.");

    if (request.ApprovedAmount > claim.Amount)
        return new Error(ErrorType.BusinessRule, "ApprovedAmount cannot exceed Amount.");

    claim.ApprovedAmount = request.ApprovedAmount;
    claim.Status = ClaimStatus.Approved;
    await db.SaveChangesAsync(ct);
    return claim.ToDto();
}
```

**Mapping to HTTP in one place**

```csharp
public static class ResultExtensions
{
    public static IResult ToHttpResult<T>(this Result<T> result) =>
        result.IsSuccess
            ? TypedResults.Ok(result.Value)
            : TypedResults.Problem(
                statusCode: result.Error!.Type switch
                {
                    ErrorType.NotFound     => StatusCodes.Status404NotFound,
                    ErrorType.Validation   => StatusCodes.Status400BadRequest,
                    ErrorType.Conflict     => StatusCodes.Status409Conflict,
                    ErrorType.BusinessRule => StatusCodes.Status422UnprocessableEntity,
                    _                      => StatusCodes.Status500InternalServerError
                },
                detail: result.Error.Message);
}

// minimal API
group.MapPost("/{id:int}/approve", async (int id, ApproveClaimRequest req, IClaimService s, CancellationToken ct) =>
    (await s.ApproveAsync(id, req, ct)).ToHttpResult());
```

| | Exceptions + global handler | Result&lt;T&gt; |
| --- | --- | --- |
| Code in service | Short: `throw new NotFoundException(...)` | Explicit returns everywhere |
| Visibility of failure | Hidden: signature doesn't show it | Visible in the return type |
| Caller can forget to handle | Yes, but the handler catches it | Compiler nudges you (must inspect `IsSuccess`) |
| Performance | Throwing is expensive (stack capture); fine for rare cases, costly under load | Cheap |
| Composability | Natural with deep call stacks | Needs mapping/`Bind` helpers at each layer |
| Boilerplate | Low | Higher (or use a library like ErrorOr, FluentResults) |
| Best for | Truly unexpected failures; small teams wanting simplicity | Expected outcomes (not found, rule violations) in larger codebases |

A common middle ground: `Result<T>` (or exceptions) for expected business outcomes, and **always** a global `IExceptionHandler` as the safety net for real bugs.

## 8. Logging Exceptions

- Log **once**, at the boundary (the global handler). Don't `catch`, log and re-throw at every layer: it creates duplicate log entries.
- Pass the exception object as the first argument so the stack trace is captured structurally: `logger.LogError(ex, "Failed to approve claim {ClaimId}", id);`
- Use `Error` for 5xx (bugs, outages), `Warning` or `Information` for expected 4xx outcomes. Don't page anyone for a 404.
- Include identifiers (ClaimId, route, user id) but **not** patient names, request bodies with personal data, tokens or connection strings. See the Logging page.
- Catch specific exceptions only where you can **do** something (retry, translate `DbUpdateException` for a unique key into a 409).

```csharp
catch (DbUpdateException ex) when (ex.InnerException is SqlException { Number: 2601 or 2627 })
{
    throw new ConflictException("A policy with this PolicyNo already exists.");
}
```

## 9. Never Leak Internals; Use traceId

What must **not** reach the client in production:

| Leak | Risk |
| --- | --- |
| Stack traces, file paths, line numbers | Reveals code structure and frameworks for attackers |
| `SqlException` messages | Reveal table/column names, sometimes data |
| Connection strings, server names | Direct attack targets |
| Exception type names | Fingerprinting |

How to stay safe:

- Never enable the developer exception page outside Development (`app.Environment.IsDevelopment()`).
- Only copy `exception.Message` into `detail` for your own exception types (whose messages you wrote for clients).
- Return a **`traceId`** (the W3C trace id from `Activity.Current?.Id` or `HttpContext.TraceIdentifier`; the default ProblemDetails writer adds it). Support staff search the logs by that id to find the full stack trace.

```csharp
builder.Services.AddProblemDetails(o => o.CustomizeProblemDetails = ctx =>
{
    ctx.ProblemDetails.Extensions.TryAdd("traceId",
        System.Diagnostics.Activity.Current?.Id ?? ctx.HttpContext.TraceIdentifier);
});
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Without handling, an exception becomes an empty 500 (or an aborted connection if the response started).
- The developer exception page is for Development only; production uses `UseExceptionHandler`.
- ProblemDetails (RFC 9457, replacing RFC 7807) is the standard error shape: `type`, `title`, `status`, `detail`, `instance` plus extensions.
- `AddProblemDetails()` + `AddExceptionHandler<T>()` + `app.UseExceptionHandler()` is the modern setup (.NET 8+).
- Map meaning-carrying exceptions (`NotFoundException`, `BusinessRuleException`, `ConflictException`) to 404/422/409 in one handler.
- `UseStatusCodePages()` gives empty error responses a ProblemDetails body.
- Exception handlers are singletons; return `true` only when you wrote the response.
- Result pattern makes expected failures explicit; keep a global handler anyway.
- Log once at the boundary; return a `traceId`, never a stack trace.

**Cheat sheet**

```csharp
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();

app.UseExceptionHandler();
app.UseStatusCodePages();

public sealed class GlobalExceptionHandler(IProblemDetailsService pds, ILogger<GlobalExceptionHandler> log) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext ctx, Exception ex, CancellationToken ct)
    {
        var status = ex switch { NotFoundException => 404, BusinessRuleException => 422, ConflictException => 409, _ => 500 };
        if (status == 500) log.LogError(ex, "Unhandled exception");
        ctx.Response.StatusCode = status;
        var problem = new ProblemDetails { Status = status, Detail = status < 500 ? ex.Message : "Quote the traceId." };
        return await pds.TryWriteAsync(new ProblemDetailsContext { HttpContext = ctx, Exception = ex, ProblemDetails = problem });
    }
}

// Ad-hoc problems
return Problem(statusCode: 422, title: "Business rule violated", detail: "...");
return TypedResults.Problem(statusCode: 404, detail: $"Claim {id} was not found.");
```

**Checklist**

- [ ] Explain what the client receives for an unhandled exception with no handler
- [ ] Configure the developer exception page only in Development
- [ ] Enable `AddProblemDetails()` and show a sample ProblemDetails body
- [ ] Create `NotFoundException`, `BusinessRuleException` and `ConflictException`
- [ ] Implement `GlobalExceptionHandler : IExceptionHandler` and register it
- [ ] Add `UseStatusCodePages()` and test an unknown route
- [ ] Implement a `Result<T>` and map it to HTTP results
- [ ] Verify that a 500 in Production shows no stack trace but includes `traceId`
- [ ] Find the full exception in the logs using the `traceId`

**Interview questions (short answers)**

1. **What happens to an unhandled exception in ASP.NET Core?** It propagates through middleware; if nothing handles it, the server logs it and returns an empty 500 (or aborts if the response started).
2. **Developer exception page vs exception handler?** The developer page shows full details for debugging in Development; `UseExceptionHandler` produces safe responses in production.
3. **What is ProblemDetails?** A standard JSON error format (RFC 9457, formerly RFC 7807) with `type`, `title`, `status`, `detail`, `instance` and extensions, served as `application/problem+json`.
4. **What does `AddProblemDetails()` do?** Registers `IProblemDetailsService` so exception handling, status code pages and problem results write ProblemDetails bodies.
5. **What is `IExceptionHandler`?** A .NET 8+ interface with `TryHandleAsync`; registered handlers are called by `UseExceptionHandler` in order until one returns true.
6. **What lifetime do exception handlers have?** Singleton.
7. **How would you map a NotFoundException to 404?** Pattern-match the exception type in a global `IExceptionHandler`, set the status code and write a ProblemDetails.
8. **What does `UseStatusCodePages` do?** Adds a body (ProblemDetails with `AddProblemDetails`) to 400–599 responses that don't already have one.
9. **Why not return the exception message for every error?** Messages of framework exceptions can expose SQL, paths or internal details; only expose messages you wrote for clients.
10. **What is the `traceId` for?** It correlates the client's error response with server logs and distributed traces.
11. **Exceptions vs Result pattern?** Exceptions are simple and propagate automatically but are hidden and costly; Result makes expected failures explicit and cheap but adds boilerplate.
12. **Where should you log exceptions?** Once, at the boundary (global handler), with the exception object passed to the logger.
13. **Which status for a business rule violation?** Typically 422 (or 409 for state conflicts); keep 500 for genuine server faults.
14. **Why put `UseExceptionHandler` first?** Middleware can only catch exceptions from components that run after it in the pipeline.
15. **How do you turn a unique-key violation into a 409?** Catch `DbUpdateException` with an inner `SqlException` number 2601/2627 and throw or return a conflict.
