# Model Binding

How ASP.NET Core turns the parts of an HTTP request (route values, query string, headers, body, form, DI) into typed action and handler parameters: binding sources and attributes, inference rules for controllers and minimal APIs, complex and collection types, custom binding, how binding errors become 400 ProblemDetails, and the System.Text.Json options that control the body.

## 1. What Model Binding Does

Without model binding you would parse every request by hand:

```csharp
// What model binding saves you from
var id = int.Parse((string)HttpContext.Request.RouteValues["id"]!);
var status = Enum.Parse<ClaimStatus>(HttpContext.Request.Query["status"]!);
var body = await JsonSerializer.DeserializeAsync<CreateClaimRequest>(HttpContext.Request.Body);
```

With model binding you declare what you need and the framework fills it:

```csharp
[HttpPost("{id:int}/approve")]
public ActionResult<ClaimDto> Approve(int id, ApproveClaimRequest request) { /* ... */ }
```

For each parameter, binding (1) picks a **source**, (2) reads a **string** (or the JSON body), (3) **converts** it to the parameter type, and (4) records any **errors**. In controllers the errors go into `ModelState`; with `[ApiController]` an invalid `ModelState` returns 400 before your action runs.

## 2. Binding Sources and Attributes

| Attribute | Reads from | ClaimsApi example |
| --- | --- | --- |
| `[FromRoute]` | Route template values | `GET /api/claims/{id:int}` → `int id` |
| `[FromQuery]` | Query string | `?status=Pending&page=2` → `ClaimStatus? status, int page` |
| `[FromBody]` | Request body (JSON via input formatters / System.Text.Json) | `CreateClaimRequest request` |
| `[FromHeader]` | Request headers | `[FromHeader(Name = "X-Correlation-Id")] string? correlationId` |
| `[FromForm]` | `application/x-www-form-urlencoded` or `multipart/form-data` | `IFormFile document`, form fields |
| `[FromServices]` | DI container | `[FromServices] IClaimService claims` (action injection) |
| `[FromKeyedServices("key")]` | Keyed DI service (.NET 8+) | `[FromKeyedServices("sms")] INotifier notifier` |
| `[AsParameters]` | Properties of a type, each bound separately (minimal APIs, .NET 7+) | `[AsParameters] ClaimQuery query` |

**Renaming:** `[FromQuery(Name = "min_amount")] decimal? minAmount`, `[FromRoute(Name = "claimId")] int id`.

**`[BindRequired]` / `[BindNever]`** (controllers): require a value to be present in the source, or exclude a property from binding (useful to stop clients setting `Status`).

```csharp
[HttpGet]
public ActionResult<IReadOnlyList<ClaimDto>> Search(
    [FromQuery] ClaimStatus? status,
    [FromQuery(Name = "minAmount")] decimal? minAmount,
    [FromHeader(Name = "X-Correlation-Id")] string? correlationId,
    [FromServices] ILogger<ClaimsController> logger)
{
    logger.LogInformation("Search {Status} {Min} corr={Corr}", status, minAmount, correlationId);
    return Ok(/* ... */);
}
```

## 3. Inference Rules

You rarely need the attributes because sources are **inferred**. The rules differ slightly between controllers and minimal APIs.

### Controllers with [ApiController]

| Parameter | Inferred source |
| --- | --- |
| Name matches a route template parameter | `[FromRoute]` |
| `IFormFile`, `IFormFileCollection` | `[FromForm]` |
| Type registered in DI (.NET 7+) | `[FromServices]` |
| Complex type (class/record) | `[FromBody]` |
| Anything else (simple types: `int`, `string`, `DateOnly`, enums...) | `[FromQuery]` |

**Gotcha:** a complex type parameter on a **GET** action is inferred as `[FromBody]`, so a filter object sent in the query does not bind (you get 415 or a "required" error). Add `[FromQuery]`:

```csharp
public record ClaimQuery(ClaimStatus? Status, decimal? MinAmount, int Page = 1, int PageSize = 20);

[HttpGet]
public ActionResult<PagedResult<ClaimDto>> GetAll([FromQuery] ClaimQuery query) { /* ... */ }
// GET /api/claims?status=Pending&minAmount=10000&page=1
```

**Without `[ApiController]`** (old style), complex types bind from route, query and form values combined, not from JSON; you must add `[FromBody]` explicitly.

### Minimal APIs

Checked roughly in this order:

1. Explicit attribute (`[FromRoute]`, `[FromQuery]`, `[FromHeader]`, `[FromBody]`, `[FromForm]`, `[FromServices]`, `[AsParameters]`).
2. Special types: `HttpContext`, `HttpRequest`, `HttpResponse`, `CancellationToken`, `ClaimsPrincipal`, `Stream`, `PipeReader`, `IFormFile`, `IFormFileCollection`, `IFormCollection`.
3. Types with a static `BindAsync` method.
4. Name matches a route parameter → route.
5. Simple types (`string`, primitives, enums, types with static `TryParse`) → query (route first if the name matches).
6. Type registered in DI → service.
7. Anything else (complex type) → JSON body.

Body inference is not allowed for **GET, HEAD, OPTIONS and DELETE**; a complex parameter there causes an error at startup that tells you to add an explicit attribute (`[AsParameters]`, `[FromQuery]` with `TryParse`, or `[FromBody]` if you really want a body).

**Optional vs required:** non-nullable parameters without a default are required; a missing value returns 400. `int? page` or `int page = 1` is optional.

```csharp
app.MapGet("/api/claims/{id:int}", (int id) => ...);             // route
app.MapGet("/api/claims", (ClaimStatus? status, int page = 1) => ...); // query
app.MapPost("/api/claims", (CreateClaimRequest r) => ...);         // body
app.MapGet("/api/me", (ClaimsPrincipal user) => user.Identity?.Name); // special type
```

## 4. Complex Types from the Query String

**Controllers:** use `[FromQuery]` on a class/record. Properties bind by name; nested properties use dot notation (`?paging.page=2`).

**Minimal APIs:** use `[AsParameters]`. Each property (or constructor parameter) is treated as its own handler parameter, so it can carry its own attribute.

```csharp
public record ClaimSearch(
    ClaimStatus? Status,
    decimal? MinAmount,
    DateOnly? From,
    DateOnly? To,
    [FromHeader(Name = "X-Correlation-Id")] string? CorrelationId,
    int Page = 1,
    int PageSize = 20);

app.MapGet("/api/claims", ([AsParameters] ClaimSearch search, IClaimService claims) => /* ... */);
```

```http
GET /api/claims?status=Pending&from=2025-01-01&to=2025-12-31&page=1&pageSize=10
X-Correlation-Id: 6f1d2c

HTTP/1.1 200 OK
[{"claimId":1002,"status":"Pending", ...},{"claimId":1007,"status":"Pending", ...}]
```

`[AsParameters]` can also include services (`IClaimService Claims`) and `CancellationToken`, which keeps long handler signatures tidy.

## 5. Arrays and Lists from the Query String

Repeat the key; it binds to an array or list:

```http
GET /api/claims?status=Pending&status=Approved
GET /api/claims?ids=1001&ids=1002&ids=1007
```

```csharp
// Controller
[HttpGet]
public IActionResult GetAll([FromQuery] ClaimStatus[] status, [FromQuery] List<int> ids) { /* ... */ }

// Minimal API (.NET 7+ supports arrays of simple/TryParse types from the query)
app.MapGet("/api/claims", ([FromQuery] ClaimStatus[] status, [FromQuery] int[] ids) => /* ... */);
```

- Controllers also accept indexed syntax: `?ids[0]=1001&ids[1]=1002`.
- A missing key gives an **empty** array, not null.
- Comma-separated values (`?ids=1001,1002`) are **not** split automatically; write a custom type with `TryParse` (section 8) or split the string yourself.
- Adding `[FromQuery]` explicitly on arrays is clearer and avoids body inference on POST endpoints in minimal APIs.

## 6. Binding DateOnly, Enums and Other Simple Types

| Type | Query/route format | Notes |
| --- | --- | --- |
| `int`, `decimal` | `1001`, `45000.50` | Invariant culture for query/route values (`.` decimal separator) |
| `bool` | `true` / `false` | Case-insensitive |
| `DateOnly` | `2025-05-10` | ISO format; supported in route/query in recent versions (.NET 7+) |
| `DateTime` / `DateTimeOffset` | `2025-05-10T09:30:00Z` | Prefer `DateTimeOffset` or UTC |
| `Guid` | `7c9e6679-7425-40de-944b-e07fc1f90ae7` | |
| Enum | `Pending`, `pending`, or `0` | Name match is case-insensitive; numbers also parse |
| Nullable versions | missing → `null` | Use for optional filters |

**Enum gotcha:** in the query/route, enum parsing uses `Enum.TryParse`, which accepts numeric strings, so `?status=99` may bind to an undefined value `(ClaimStatus)99`. Validate with `Enum.IsDefined` or `[EnumDataType(typeof(ClaimStatus))]` if it matters.

**JSON body is different:** query/route strings use type converters/`TryParse`, but the body is handled by System.Text.Json, which by default reads and writes enums as **numbers**. Configure the converter (section 11) so `"status":"Pending"` works in bodies and responses.

## 7. JSON Body Rules

- **One body per request.** Only one parameter can be `[FromBody]` (controllers throw at startup with more than one; minimal APIs too). Wrap multiple objects in one DTO.
- The body is a forward-only stream read **once** by the formatter. If middleware needs it, call `Request.EnableBuffering()` first.
- `Content-Type` must be `application/json` (or `+json`), otherwise **415 Unsupported Media Type**.
- An empty body for a required `[FromBody]` parameter is an error (400). Allow it with `[FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)]` in controllers or a nullable parameter (`CreateClaimRequest? request`) in minimal APIs.
- Unknown JSON properties are ignored by default (`"foo": 1` is skipped). Make them an error with `UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow` (.NET 8+).
- **Missing properties get default values.** A request without `amount` binds `Amount = 0` silently, because `decimal` cannot be null. Protect yourself:

```csharp
// Option 1: validation catches it (Amount must be > 0) - see the Validation page
// Option 2: make JSON require the property
public record CreateClaimRequest(
    int PolicyId,
    int HospitalId,
    DateOnly ClaimDate,
    [property: JsonRequired] decimal Amount);
```

  .NET 9 added `JsonSerializerOptions.RespectRequiredConstructorParameters` (and `RespectNullableAnnotations`) to make System.Text.Json enforce non-optional constructor parameters and non-nullable references; check the docs for the exact behaviour before relying on it.

- **Over-posting:** never bind entities (`Claim`) directly. A client could send `"status":"Approved","approvedAmount":120000`. Bind DTOs (`CreateClaimRequest`) that contain only what the client may set.

**Controllers: non-nullable reference properties are implicitly required.** With nullable reference types enabled, MVC treats `string PolicyNo` (non-nullable) as `[Required]`, producing *"The PolicyNo field is required."* Use `string?` for optional strings.

## 8. Custom Binding

### Static TryParse (simple values from route, query, header)

Any type with a static `TryParse` binds like a primitive. Minimal APIs use it; controllers also support it in recent versions (.NET 7+).

```csharp
// Dtos/PolicyNumber.cs
public readonly record struct PolicyNumber(string Value) : IParsable<PolicyNumber>
{
    public static bool TryParse(string? s, IFormatProvider? provider, out PolicyNumber result)
    {
        if (s is { Length: 8 } && s.StartsWith("POL-") && int.TryParse(s.AsSpan(4), out _))
        {
            result = new PolicyNumber(s);
            return true;
        }
        result = default;
        return false;
    }

    public static PolicyNumber Parse(string s, IFormatProvider? provider) =>
        TryParse(s, provider, out var r) ? r : throw new FormatException($"Invalid policy number '{s}'.");
}

app.MapGet("/api/policies/by-number/{policyNo}", (PolicyNumber policyNo) => /* ... */);
// GET /api/policies/by-number/POL-1001 -> binds; /by-number/ABC -> 400
```

A comma-separated list type works the same way:

```csharp
public record IdList(int[] Ids)
{
    public static bool TryParse(string? s, out IdList result)
    {
        var parts = (s ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var ids = new int[parts.Length];
        for (int i = 0; i < parts.Length; i++)
            if (!int.TryParse(parts[i], out ids[i])) { result = new([]); return false; }
        result = new(ids);
        return true;
    }
}
// GET /api/claims/batch?ids=1001,1002,1007   ->  (IdList ids) => ...
```

### Static BindAsync (minimal APIs: full access to HttpContext)

```csharp
public record PagingInfo(int Page, int PageSize)
{
    public static ValueTask<PagingInfo?> BindAsync(HttpContext ctx, ParameterInfo parameter)
    {
        int.TryParse(ctx.Request.Query["page"], out var page);
        int.TryParse(ctx.Request.Query["pageSize"], out var size);
        return ValueTask.FromResult<PagingInfo?>(new(
            page < 1 ? 1 : page,
            size is < 1 or > 100 ? 20 : size));
    }
}

app.MapGet("/api/claims", (PagingInfo paging, IClaimService claims) => /* ... */);
```

### Custom model binders (controllers)

For full control in MVC implement `IModelBinder` and attach it with `[ModelBinder(typeof(...))]` or a binder provider. Rarely needed now that `TryParse` works; typical uses are reading values from several sources or decrypting IDs.

```csharp
public class CommaSeparatedIntsBinder : IModelBinder
{
    public Task BindModelAsync(ModelBindingContext ctx)
    {
        var raw = ctx.ValueProvider.GetValue(ctx.ModelName).FirstValue;
        if (string.IsNullOrWhiteSpace(raw)) { ctx.Result = ModelBindingResult.Success(Array.Empty<int>()); return Task.CompletedTask; }

        try
        {
            var ids = raw.Split(',').Select(int.Parse).ToArray();
            ctx.Result = ModelBindingResult.Success(ids);
        }
        catch (FormatException)
        {
            ctx.ModelState.AddModelError(ctx.ModelName, "ids must be comma-separated integers.");
            ctx.Result = ModelBindingResult.Failed();
        }
        return Task.CompletedTask;
    }
}

[HttpGet("batch")]
public IActionResult Batch([ModelBinder(typeof(CommaSeparatedIntsBinder))] int[] ids) => Ok(ids);
```

## 9. Form Data and Files

```csharp
// Controller: upload a claim document
[HttpPost("{id:int}/documents")]
[RequestSizeLimit(10 * 1024 * 1024)]
public async Task<IActionResult> Upload(int id, IFormFile file, [FromForm] string documentType)
{
    if (file.Length == 0) return BadRequest();
    await using var stream = file.OpenReadStream();
    // save to blob storage...
    return NoContent();
}
```

```bash
curl -F "file=@bill.pdf" -F "documentType=HospitalBill" http://localhost:5080/api/claims/1002/documents
```

Minimal APIs (.NET 8+) bind `IFormFile` and `[FromForm]` complex types, and **form endpoints validate antiforgery tokens by default**. For a pure API called by non-browser clients with bearer tokens, add `.DisableAntiforgery()` to the endpoint. File uploads get a full treatment later in this section.

## 10. Binding Errors and 400 ProblemDetails

**Controllers with `[ApiController]`:** conversion errors and validation errors go into `ModelState`; the `ModelStateInvalidFilter` returns **400** with `ValidationProblemDetails` before the action runs.

```http
GET /api/claims/search?minAmount=abc

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json; charset=utf-8

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": { "minAmount": ["The value 'abc' is not valid for minAmount."] },
  "traceId": "00-1a2b...-00"
}
```

Malformed JSON shows the JSON path as the key, for example `"$.amount"`.

**Route values that fail a constraint** (`/api/claims/abc` with `{id:int}`) never reach binding: the route does not match, so the result is **404**.

**Minimal APIs:** a parameter that cannot be bound (bad `int`, missing required value, invalid JSON) returns **400**. In Development, `RouteHandlerOptions.ThrowOnBadRequest` is on, so the developer exception page shows the exact cause. With `builder.Services.AddProblemDetails()` registered, the 400 has a ProblemDetails body instead of an empty one. To return a custom error, accept a string or nullable and validate yourself, or use a custom `TryParse`/`BindAsync` type.

```csharp
builder.Services.AddProblemDetails();   // consistent ProblemDetails for binding and other errors
```

**Checking ModelState manually** (when automatic 400 is suppressed or for extra rules):

```csharp
if (request.ClaimDate > DateOnly.FromDateTime(DateTime.Today))
{
    ModelState.AddModelError(nameof(request.ClaimDate), "Claim date cannot be in the future.");
    return ValidationProblem(ModelState);
}
```

## 11. System.Text.Json Options

ASP.NET Core uses `JsonSerializerDefaults.Web`: camelCase names, case-insensitive reading, numbers allowed as strings. Make enums readable as strings in ClaimsApi:

```csharp
using System.Text.Json.Serialization;

// Controllers (MVC formatters)
builder.Services.AddControllers()
    .AddJsonOptions(o =>
    {
        o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
        o.JsonSerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never; // keep "approvedAmount": null
    });

// Minimal APIs (and TypedResults/Results.Json) use a separate options object
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter());
});
```

**Two option objects:** `Microsoft.AspNetCore.Mvc.JsonOptions` (controllers, via `AddJsonOptions`) and `Microsoft.AspNetCore.Http.Json.JsonOptions` (minimal APIs, via `ConfigureHttpJsonOptions`). If a project has both styles, configure both, or enum and naming behaviour will differ between endpoints.

**Per-type alternative:** put the converter on the enum itself so every serializer uses it:

```csharp
[JsonConverter(typeof(JsonStringEnumConverter<ClaimStatus>))]   // generic form, AOT friendly (.NET 8+)
public enum ClaimStatus { Pending, Approved, Rejected, Settled }
```

| Option | Default (web) | Typical change |
| --- | --- | --- |
| `PropertyNamingPolicy` | `JsonNamingPolicy.CamelCase` | `SnakeCaseLower` (.NET 8+) if your clients expect `claim_id` |
| `PropertyNameCaseInsensitive` | `true` | Leave on |
| `NumberHandling` | `AllowReadingFromString` | Strict: `JsonNumberHandling.Strict` |
| `DefaultIgnoreCondition` | `Never` | `WhenWritingNull` to omit nulls |
| `Converters` | none | `JsonStringEnumConverter` |
| `ReferenceHandler` | none | `IgnoreCycles` only as a band-aid; return DTOs instead of entities |
| `UnmappedMemberHandling` | `Skip` | `Disallow` to reject unknown fields (.NET 8+) |
| `TypeInfoResolver` | reflection | Source-generated `JsonSerializerContext` for AOT/performance |

Result with the enum converter:

```json
{"claimId":1002,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline","claimDate":"2025-09-02","amount":120000,"approvedAmount":null,"status":"Pending"}
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Binding sources: route, query, body, header, form, services (keyed services .NET 8+), and `[AsParameters]` for minimal APIs.
- With `[ApiController]`: route-named → route, `IFormFile` → form, DI types → services, complex → body, everything else → query.
- Complex types on GET need `[FromQuery]` (controllers) or `[AsParameters]` (minimal APIs).
- Minimal APIs do not infer a body for GET/HEAD/OPTIONS/DELETE.
- Repeated query keys bind to arrays/lists; comma-separated values need custom parsing.
- Only one body parameter per request; bind DTOs, never entities (over-posting).
- Missing JSON value-type properties silently become defaults; use validation or `[JsonRequired]`.
- Binding errors become 400 ValidationProblemDetails in controllers; in minimal APIs a 400 (ProblemDetails with `AddProblemDetails()`).
- Controllers and minimal APIs have separate JSON options; configure `JsonStringEnumConverter` in both.

**Cheat sheet**

```csharp
// Controller
[HttpGet("{id:int}")] public IActionResult Get(int id) ...                       // route
[HttpGet] public IActionResult List([FromQuery] ClaimQuery q, [FromQuery] ClaimStatus[] status) ...
[HttpPost] public IActionResult Create(CreateClaimRequest r) ...                // body (inferred)
public IActionResult X([FromHeader(Name = "X-Correlation-Id")] string? corr,
                       [FromServices] IClaimService s, [FromKeyedServices("sms")] INotifier n) ...

// Minimal API
app.MapGet("/api/claims", ([AsParameters] ClaimSearch s) => ...);
app.MapGet("/api/policies/by-number/{policyNo}", (PolicyNumber policyNo) => ...);   // TryParse
app.MapPost("/api/claims/{id:int}/documents", (int id, IFormFile file) => ...).DisableAntiforgery();

// JSON
builder.Services.AddControllers().AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services.AddProblemDetails();
```

**Checklist**

- [ ] List every binding source attribute and an example for each
- [ ] State the `[ApiController]` inference rules and the minimal API rules
- [ ] Bind a filter object from the query in both styles
- [ ] Bind `?status=Pending&status=Approved` to an array
- [ ] Explain why missing JSON numbers become 0 and how to prevent it
- [ ] Write a `TryParse` type (`PolicyNumber`) and a `BindAsync` type
- [ ] Show the 400 ProblemDetails for a binding error
- [ ] Configure camelCase and string enums for controllers and minimal APIs
- [ ] Explain over-posting and why DTOs prevent it

**Interview questions (short answers)**

1. **What is model binding?** The process that maps request data (route, query, headers, body, form) to action or handler parameters.
2. **How does `[ApiController]` infer binding sources?** Route-matching names from route, `IFormFile` from form, DI types from services, complex types from body, the rest from query.
3. **Why does a complex type on a GET action fail to bind from the query?** It is inferred as `[FromBody]`; add `[FromQuery]`.
4. **Can an action have two `[FromBody]` parameters?** No; the body is read once. Combine them into one DTO.
5. **What is `[AsParameters]`?** A minimal API attribute that binds each property of a type as a separate parameter (.NET 7+).
6. **How do you bind a list from the query string?** Repeat the key (`?ids=1&ids=2`) and use an array or `List<T>` parameter.
7. **How do you bind a custom type from a route value?** Give it a static `TryParse` method (or implement `IParsable<T>`).
8. **What is `BindAsync`?** A static method on a type that minimal APIs call with the `HttpContext` to build the parameter.
9. **What happens when binding fails in a controller?** Errors go into `ModelState` and `[ApiController]` returns 400 `ValidationProblemDetails`.
10. **What is over-posting?** Clients setting properties they should not (e.g. `Status`) because an entity was bound directly; prevent it with request DTOs.
11. **How do you serialize enums as strings?** Add `JsonStringEnumConverter` via `AddJsonOptions` (controllers), `ConfigureHttpJsonOptions` (minimal APIs) or `[JsonConverter]` on the enum.
12. **What naming does ASP.NET Core JSON use by default?** camelCase, with case-insensitive property matching on input.
13. **What is `[FromKeyedServices]`?** An attribute (.NET 8+) that injects a keyed DI registration into a parameter.
14. **What happens if `/api/claims/abc` hits `{id:int}`?** The route constraint fails, so no endpoint matches and the response is 404, not 400.
