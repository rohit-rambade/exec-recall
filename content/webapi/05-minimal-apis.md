# Minimal APIs

Building endpoints without controllers: `MapGet`/`MapPost`/..., handlers, parameter binding, `Results` vs `TypedResults`, union return types, route groups, endpoint filters, organising endpoints in `Endpoints/ClaimEndpoints.cs`, OpenAPI metadata, and when to choose minimal APIs over controllers.

## 1. What Minimal APIs Are

Minimal APIs (.NET 6+) map a route and HTTP method directly to a **handler** (a lambda or method) with no controller class. Since .NET 8 they are the default for `dotnet new webapi`.

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi();
var app = builder.Build();

app.MapGet("/api/hello", () => "Hello from ClaimsApi");

app.Run();
```

They run on the same pipeline, routing, DI, auth and OpenAPI as controllers. What you lose is the MVC layer (model state, MVC filters, formatters, conventions); what you gain is less code, faster startup and Native AOT support.

| Feature | Version |
| --- | --- |
| `MapGet` etc., parameter binding, `Results` | .NET 6 |
| `TypedResults`, `Results<T1, T2>`, route groups (`MapGroup`), endpoint filters, `[AsParameters]` | .NET 7 |
| Form binding (`[FromForm]` complex types), keyed services, Native AOT template | .NET 8 |
| Built-in OpenAPI document generation (`AddOpenApi`) | .NET 9 |
| Built-in validation (`AddValidation()` with DataAnnotations) | .NET 10 |

## 2. Map Methods

| Method | HTTP method |
| --- | --- |
| `app.MapGet(pattern, handler)` | GET |
| `app.MapPost(...)` | POST |
| `app.MapPut(...)` | PUT |
| `app.MapPatch(...)` | PATCH (.NET 7+) |
| `app.MapDelete(...)` | DELETE |
| `app.MapMethods(pattern, ["HEAD", "OPTIONS"], handler)` | Any list of methods |
| `app.Map(pattern, handler)` | All methods |
| `app.MapFallback(handler)` | Anything not matched |

The same route templates and constraints as controllers work here: `"/api/claims/{id:int}"`, `"{page:int=1}"`, `"{**path}"`.

```csharp
app.MapGet("/api/claims", async (IClaimService claims, CancellationToken ct) =>
    TypedResults.Ok(await claims.GetAllAsync(ct: ct)));

app.MapGet("/api/claims/{id:int}", async (int id, IClaimService claims, CancellationToken ct) =>
    await claims.GetByIdAsync(id, ct) is { } claim
        ? Results.Ok(claim)
        : Results.NotFound());

app.MapPost("/api/claims", async (CreateClaimRequest request, IClaimService claims, CancellationToken ct) =>
{
    var created = await claims.CreateAsync(request, ct);
    return Results.Created($"/api/claims/{created.ClaimId}", created);
});

app.MapDelete("/api/claims/{id:int}", async (int id, IClaimService claims, CancellationToken ct) =>
    await claims.DeleteAsync(id, ct) ? Results.NoContent() : Results.NotFound());
```

**What a handler can return**

| Return value | Response |
| --- | --- |
| `string` | 200, `text/plain` |
| Any other object (`ClaimDto`, list) | 200, JSON |
| `IResult` (`Results.Ok(...)`, `TypedResults.NotFound()`) | Whatever the result writes |
| `Task<T>` / `ValueTask<T>` | Awaited, then as above |
| `void` / `Task` | 200 with empty body |

## 3. Lambda vs Method Handlers

**Inline lambda:** quick, good for one-liners. Gets hard to read and test as it grows.

**Method group (static or instance method):** named, unit-testable, and the method name can become the OpenAPI operation id.

```csharp
app.MapGet("/api/claims/{id:int}", ClaimHandlers.GetById);

public static class ClaimHandlers
{
    public static async Task<Results<Ok<ClaimDto>, NotFound>> GetById(
        int id, IClaimService claims, CancellationToken ct)
        => await claims.GetByIdAsync(id, ct) is { } claim
            ? TypedResults.Ok(claim)
            : TypedResults.NotFound();
}
```

**Local function** inside `Program.cs` also works. Prefer static methods in a class under `Endpoints/` for real projects (see section 8).

**Unit testing a handler** is just calling a method:

```csharp
var result = await ClaimHandlers.GetById(9999, fakeService, CancellationToken.None);
Assert.IsType<NotFound>(result.Result);
```

## 4. Parameter Binding in Minimal APIs

Handler parameters are bound automatically from the request. Explicit attributes are available when inference is not what you want.

| Source | Inferred when | Explicit attribute |
| --- | --- | --- |
| Route | Name matches a route parameter (`{id}` → `int id`) | `[FromRoute]` |
| Query string | Simple type (`int`, `string`, `DateOnly`, enum, types with `TryParse`) not in the route | `[FromQuery]` |
| Header | Never inferred | `[FromHeader(Name = "X-Correlation-Id")]` |
| Body (JSON) | Complex type on POST/PUT/PATCH | `[FromBody]` |
| Form | Never inferred, except `IFormFile`/`IFormFileCollection`/`IFormCollection` | `[FromForm]` |
| DI services | Type is registered in the container | `[FromServices]`, `[FromKeyedServices("key")]` |
| Special types | `HttpContext`, `HttpRequest`, `HttpResponse`, `CancellationToken` (request aborted), `ClaimsPrincipal` (user), `Stream`/`PipeReader` (raw body) | none needed |
| Grouped | Several parameters in one type | `[AsParameters]` |

```csharp
app.MapGet("/api/claims/search", (
        ClaimStatus? status,                                   // ?status=Pending
        decimal? minAmount,                                    // ?minAmount=50000
        [FromHeader(Name = "X-Correlation-Id")] string? correlationId,
        IClaimService claims,                                  // DI
        ClaimsPrincipal user,                                  // current user
        CancellationToken ct) => { /* ... */ });
```

**Nullability decides "required":** a non-nullable `int page` query parameter without a default is **required**; missing it returns 400. Use `int? page` or `int page = 1` to make it optional.

**`[AsParameters]`** groups many parameters into a record or class (.NET 7+):

```csharp
public record ClaimQuery(ClaimStatus? Status, decimal? MinAmount, int Page = 1, int PageSize = 20);

app.MapGet("/api/claims", (
        [AsParameters] ClaimQuery query,
        IClaimService claims) => /* ... */);
// GET /api/claims?status=Pending&page=2
```

Full binding rules (arrays, `TryParse`, `BindAsync`, JSON options) are on the **Model Binding** page.

## 5. Results vs TypedResults

Both are static factory classes for `IResult` responses.

| | `Results.Ok(dto)` | `TypedResults.Ok(dto)` |
| --- | --- | --- |
| Returns | `IResult` (interface) | `Ok<ClaimDto>` (concrete type) |
| OpenAPI metadata | Not inferred; add `.Produces<ClaimDto>(200)` | Inferred automatically from the return type |
| Unit testing | Must cast to check status/value | Strongly typed: `result.Value`, `result.StatusCode` |
| Mixing results in one lambda | Easy (all are `IResult`) | Need a `Results<...>` union return type |

**Prefer `TypedResults`** for new code.

**Union return types `Results<T1, ..., T6>`** (.NET 7+) let one handler return several typed results while keeping OpenAPI metadata for all of them:

```csharp
static async Task<Results<Ok<ClaimDto>, NotFound, Conflict<ProblemDetails>, ValidationProblem>> Approve(
    int id, ApproveClaimRequest request, IClaimService claims, CancellationToken ct)
{
    var (result, claim) = await claims.ApproveAsync(id, request.ApprovedAmount, ct);
    return result switch
    {
        ClaimActionResult.Ok            => TypedResults.Ok(claim!),
        ClaimActionResult.NotFound      => TypedResults.NotFound(),
        ClaimActionResult.InvalidState  => TypedResults.Conflict(new ProblemDetails
                                           { Title = "Only a Pending claim can be approved.", Status = 409 }),
        _                               => TypedResults.ValidationProblem(new Dictionary<string, string[]>
                                           { ["ApprovedAmount"] = ["Must be > 0 and <= the claim amount."] })
    };
}
```

The C# compiler converts each `TypedResults.X(...)` to the union through implicit operators. A lambda that returns different `TypedResults` types without a declared union **does not compile** (the compiler cannot infer one return type); declare the union or use `Results`.

**Common results** (both classes): `Ok`, `Created`, `CreatedAtRoute`, `Accepted`, `NoContent`, `BadRequest`, `NotFound`, `Conflict`, `UnprocessableEntity`, `Unauthorized`, `Forbid`, `Problem`, `ValidationProblem`, `StatusCode`, `File`, `Stream`, `Redirect`, `Json`, `Text`. Details are on the **Returning Responses & Status Codes** page.

## 6. Route Groups

`MapGroup` (.NET 7+) creates a shared prefix and shared configuration for many endpoints.

```csharp
var claims = app.MapGroup("/api/claims")
    .WithTags("Claims");                  // applies to every endpoint in the group
    // .RequireAuthorization()            // e.g. all claim endpoints need a logged-in user
    // .AddEndpointFilter<LoggingFilter>()

claims.MapGet("/", ClaimHandlers.GetAll);                 // GET    /api/claims
claims.MapGet("/{id:int}", ClaimHandlers.GetById);        // GET    /api/claims/1001
claims.MapPost("/", ClaimHandlers.Create);                // POST   /api/claims
claims.MapPut("/{id:int}", ClaimHandlers.Update);         // PUT    /api/claims/1001
claims.MapDelete("/{id:int}", ClaimHandlers.Delete);      // DELETE /api/claims/1001
claims.MapPost("/{id:int}/approve", ClaimHandlers.Approve)
      .RequireAuthorization("CanApproveClaims");          // stricter policy on one endpoint
```

- Groups can be **nested**: `var v1 = app.MapGroup("/api/v1"); var claims = v1.MapGroup("/claims");`
- Group prefixes can contain parameters: `app.MapGroup("/api/policies/{policyId:int}")`, and handlers bind `policyId`.
- Conventions on a group (auth, filters, tags, CORS, rate limiting, caching) apply to all its endpoints; endpoint-level calls add to them.

## 7. Endpoint Filters

Endpoint filters (.NET 7+) run code **before and after a handler**, with access to its arguments. They are the minimal-API equivalent of MVC action filters.

```csharp
// Inline filter: reject non-positive ids before the handler runs
claims.MapGet("/{id:int}", ClaimHandlers.GetById)
      .AddEndpointFilter(async (context, next) =>
      {
          var id = context.GetArgument<int>(0);
          if (id <= 0)
              return TypedResults.ValidationProblem(new Dictionary<string, string[]>
                  { ["id"] = ["Claim id must be positive."] });

          return await next(context);          // call the next filter / the handler
      });
```

```csharp
// Reusable filter class: timing log
public class TimingFilter(ILogger<TimingFilter> logger) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context,
                                                EndpointFilterDelegate next)
    {
        var start = Stopwatch.GetTimestamp();
        var result = await next(context);
        logger.LogInformation("{Path} took {Ms} ms",
            context.HttpContext.Request.Path, Stopwatch.GetElapsedTime(start).TotalMilliseconds);
        return result;
    }
}

claims.AddEndpointFilter<TimingFilter>();      // on the whole group
```

- Filters run in the order added (first added runs outermost), group filters before endpoint filters.
- Filter classes are created with DI (constructor injection works).
- A filter can short-circuit by returning a result without calling `next`.
- Validation in .NET 10: `builder.Services.AddValidation()` validates DataAnnotations on minimal API parameters automatically and returns 400 ProblemDetails; earlier versions needed a filter or a library such as FluentValidation (see the **Validation** page).

## 8. Organising Endpoints: Endpoints/ClaimEndpoints.cs

Do not leave dozens of `Map...` calls in `Program.cs`. Put each resource's endpoints in an extension method on `IEndpointRouteBuilder`.

```csharp
// Endpoints/ClaimEndpoints.cs
using ClaimsApi.Dtos;
using ClaimsApi.Models;
using ClaimsApi.Services;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;

namespace ClaimsApi.Endpoints;

public static class ClaimEndpoints
{
    public static IEndpointRouteBuilder MapClaimEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/claims").WithTags("Claims");

        group.MapGet("/", GetAll).WithName("GetClaims");
        group.MapGet("/{id:int}", GetById).WithName("GetClaimById");
        group.MapPost("/", Create).WithName("CreateClaim");
        group.MapPut("/{id:int}", Update).WithName("UpdateClaim");
        group.MapDelete("/{id:int}", Delete).WithName("DeleteClaim");
        group.MapPost("/{id:int}/approve", Approve).WithName("ApproveClaim");

        app.MapGet("/api/policies/{policyId:int}/claims", GetByPolicy)
           .WithTags("Policies").WithName("GetPolicyClaims");

        return app;
    }

    static async Task<Ok<IReadOnlyList<ClaimDto>>> GetAll(
        ClaimStatus? status, IClaimService claims, CancellationToken ct)
        => TypedResults.Ok(await claims.GetAllAsync(status, ct));

    static async Task<Results<Ok<ClaimDto>, NotFound>> GetById(
        int id, IClaimService claims, CancellationToken ct)
        => await claims.GetByIdAsync(id, ct) is { } claim ? TypedResults.Ok(claim) : TypedResults.NotFound();

    static async Task<CreatedAtRoute<ClaimDto>> Create(
        CreateClaimRequest request, IClaimService claims, CancellationToken ct)
    {
        var created = await claims.CreateAsync(request, ct);
        return TypedResults.CreatedAtRoute(created, "GetClaimById", new { id = created.ClaimId });
    }

    static async Task<Results<NoContent, NotFound>> Update(
        int id, UpdateClaimRequest request, IClaimService claims, CancellationToken ct)
        => await claims.UpdateAsync(id, request, ct) ? TypedResults.NoContent() : TypedResults.NotFound();

    static async Task<Results<NoContent, NotFound>> Delete(
        int id, IClaimService claims, CancellationToken ct)
        => await claims.DeleteAsync(id, ct) ? TypedResults.NoContent() : TypedResults.NotFound();

    static async Task<Results<Ok<ClaimDto>, NotFound, Conflict<ProblemDetails>, ValidationProblem>> Approve(
        int id, ApproveClaimRequest request, IClaimService claims, CancellationToken ct)
    {
        var (result, claim) = await claims.ApproveAsync(id, request.ApprovedAmount, ct);
        return result switch
        {
            ClaimActionResult.Ok           => TypedResults.Ok(claim!),
            ClaimActionResult.NotFound     => TypedResults.NotFound(),
            ClaimActionResult.InvalidState => TypedResults.Conflict(new ProblemDetails
                                              { Title = "Only a Pending claim can be approved.", Status = 409 }),
            _ => TypedResults.ValidationProblem(new Dictionary<string, string[]>
                 { ["ApprovedAmount"] = ["Must be > 0 and <= the claim amount."] })
        };
    }

    static async Task<Ok<IReadOnlyList<ClaimDto>>> GetByPolicy(
        int policyId, IClaimService claims, CancellationToken ct)
        => TypedResults.Ok(await claims.GetByPolicyAsync(policyId, ct));
}
```

```csharp
// Program.cs
using ClaimsApi.Endpoints;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<IClaimService, ClaimService>();

var app = builder.Build();
if (app.Environment.IsDevelopment()) app.MapOpenApi();
app.UseHttpsRedirection();

app.MapClaimEndpoints();
// app.MapHospitalEndpoints();  app.MapPatientEndpoints();

app.Run();
```

Other organisation styles: one class per endpoint (REPR pattern: Request-Endpoint-Response), or libraries such as FastEndpoints and Carter that add discovery and structure on top.

## 9. Endpoint Metadata

Fluent methods attach metadata used by OpenAPI, link generation and auth.

| Method | Purpose |
| --- | --- |
| `.WithName("GetClaimById")` | Unique endpoint name: used by `CreatedAtRoute`, `LinkGenerator`, and as OpenAPI `operationId` |
| `.WithTags("Claims")` | Groups operations in OpenAPI UIs |
| `.WithSummary("Get a claim")`, `.WithDescription("...")` | OpenAPI text |
| `.Produces<ClaimDto>(200)`, `.Produces(404)` | Declare responses (needed when using `Results` instead of `TypedResults`) |
| `.ProducesProblem(409)`, `.ProducesValidationProblem()` | Declare ProblemDetails responses |
| `.Accepts<CreateClaimRequest>("application/json")` | Declare request body type |
| `.ExcludeFromDescription()` | Hide from OpenAPI |
| `.RequireAuthorization("CanApproveClaims")`, `.AllowAnonymous()` | Authorization |
| `.RequireCors("Spa")`, `.RequireRateLimiting("fixed")`, `.CacheOutput()` | Per-endpoint middleware policies |
| `.WithMetadata(new SomeAttribute())` | Arbitrary metadata |

```csharp
group.MapGet("/{id:int}", GetById)
     .WithName("GetClaimById")
     .WithSummary("Get one claim by id")
     .Produces<ClaimDto>(StatusCodes.Status200OK)       // redundant with TypedResults, shown for Results users
     .ProducesProblem(StatusCodes.Status404NotFound);
```

Attributes also work on handler methods and lambdas: `[EndpointSummary("...")]`, `[EndpointDescription("...")]`, `[Tags("Claims")]`, `[ProducesResponseType<ClaimDto>(200)]`, `[Authorize]`.

## 10. Controllers vs Minimal APIs

| Aspect | Controllers | Minimal APIs |
| --- | --- | --- |
| Structure | Classes + attributes, conventions | Map calls + handlers, you choose the structure |
| Boilerplate | More | Less |
| Model validation | Automatic with `[ApiController]` (ModelState) | `AddValidation()` in .NET 10; filters/libraries before that |
| Filters | MVC filters (action, resource, result, exception, authorization) | Endpoint filters |
| Content negotiation / XML | Yes (formatters) | JSON only |
| `JsonPatchDocument`, `[FromForm]` complex models | Mature support | Form binding since .NET 8; JSON Patch via the package manually |
| Model binders / application model conventions | Yes | `TryParse`/`BindAsync` instead |
| Performance and startup | Good | Slightly faster, lower allocations |
| Native AOT | Not supported | Supported (with `CreateSlimBuilder`, source-generated JSON) |
| OpenAPI | Built-in generator supports both | Built-in generator supports both |
| Testing | Controller classes + `WebApplicationFactory` | Static handlers + `WebApplicationFactory` |
| Familiarity | Most existing .NET codebases and teams | Newer projects, Node/Go-style developers |

**Choose controllers when:** the team knows MVC, the API is large with many cross-cutting filters, you need XML/content negotiation, custom model binders or mature `JsonPatchDocument` support, or you are extending an existing controller codebase.

**Choose minimal APIs when:** you build small focused services or microservices, want Native AOT or the lowest overhead, prefer explicit code to conventions, or start a new project on .NET 8+.

Both can live in the same project. ClaimsApi uses controllers as the main style and shows minimal-API equivalents in `Endpoints/`.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Minimal APIs map route + method to a handler with `MapGet/MapPost/MapPut/MapPatch/MapDelete`; they are the template default since .NET 8.
- Parameters bind from route, query, body, headers, DI and special types; nullable or defaulted parameters are optional.
- `TypedResults` returns concrete types that give OpenAPI metadata and easy unit testing; `Results` returns `IResult`.
- Use `Results<Ok<T>, NotFound, ...>` when one handler returns several typed results.
- `MapGroup` shares a prefix and conventions (tags, auth, filters) across endpoints.
- Endpoint filters wrap handlers, can inspect arguments and can short-circuit.
- Keep `Program.cs` small: put endpoints in `Endpoints/ClaimEndpoints.cs` with a `MapClaimEndpoints` extension method.
- `.WithName` gives a unique name for link generation and OpenAPI operation ids.
- .NET 10 adds built-in DataAnnotations validation for minimal APIs via `AddValidation()`.

**Cheat sheet**

```csharp
var g = app.MapGroup("/api/claims").WithTags("Claims").RequireAuthorization();
g.MapGet("/", (ClaimStatus? status, IClaimService s) => ...);
g.MapGet("/{id:int}", async Task<Results<Ok<ClaimDto>, NotFound>> (int id, IClaimService s) =>
    await s.GetByIdAsync(id) is { } c ? TypedResults.Ok(c) : TypedResults.NotFound())
 .WithName("GetClaimById");
g.MapPost("/", async (CreateClaimRequest r, IClaimService s) =>
{ var c = await s.CreateAsync(r); return TypedResults.CreatedAtRoute(c, "GetClaimById", new { id = c.ClaimId }); });
g.MapDelete("/{id:int}", ...).AddEndpointFilter<TimingFilter>();
app.MapGet("/api/claims/search", ([AsParameters] ClaimQuery q) => ...);
builder.Services.AddValidation();   // .NET 10: DataAnnotations validation for minimal APIs
app.MapClaimEndpoints();            // extension method in Endpoints/ClaimEndpoints.cs
```

**Checklist**

- [ ] Write GET/POST/PUT/DELETE claim endpoints with `Map*` methods
- [ ] Move handlers from lambdas to static methods and unit test one
- [ ] Bind route, query, header, body and DI parameters; use `[AsParameters]`
- [ ] Explain `Results` vs `TypedResults` and use a `Results<...>` union
- [ ] Create a route group with shared tags and authorization
- [ ] Write an inline endpoint filter and a reusable `IEndpointFilter` class
- [ ] Organise endpoints in `Endpoints/ClaimEndpoints.cs`
- [ ] Add `WithName`, `WithTags`, `Produces` metadata and check `/openapi/v1.json`
- [ ] Argue for controllers or minimal APIs for a given project

**Interview questions (short answers)**

1. **What are minimal APIs?** A way to define HTTP endpoints by mapping routes directly to handlers without controllers, introduced in .NET 6.
2. **`Results` vs `TypedResults`?** `Results` methods return `IResult`; `TypedResults` return concrete types like `Ok<T>`, which provide OpenAPI metadata and simpler unit tests.
3. **What is `Results<T1, T2>`?** A union return type that lets a handler return one of several typed results while keeping metadata for each.
4. **What are route groups?** `MapGroup` creates a shared route prefix and shared conventions (auth, filters, tags) for a set of endpoints.
5. **What are endpoint filters?** Components that run before and after a minimal API handler, with access to its arguments, and can short-circuit the request.
6. **How do you avoid a huge Program.cs?** Put endpoint mappings in extension methods (e.g. `MapClaimEndpoints`) or use groups per feature.
7. **How are parameters bound in minimal APIs?** By convention: route names, then special types and DI services, simple types from query, complex types from the JSON body; attributes override.
8. **What does `[AsParameters]` do?** Binds the properties of a class or record as if each were a separate handler parameter.
9. **How do you validate input in minimal APIs?** In .NET 10, `AddValidation()` validates DataAnnotations automatically; before that, use endpoint filters or FluentValidation.
10. **Can minimal APIs and controllers coexist?** Yes, in the same app and pipeline.
11. **Which supports Native AOT?** Minimal APIs; MVC controllers do not.
12. **What is `WithName` used for?** It gives the endpoint a unique name for link generation (`CreatedAtRoute`) and the OpenAPI operation id.
13. **When would you still choose controllers?** Large APIs, teams used to MVC, MVC filters, content negotiation/XML, custom model binders or existing controller codebases.
14. **Is a non-nullable query parameter required?** Yes; a missing `int page` without a default returns 400. Make it nullable or give it a default.
