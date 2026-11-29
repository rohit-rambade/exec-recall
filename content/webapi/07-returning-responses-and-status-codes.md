# Returning Responses & Status Codes

How to send the right status code and body from controllers and minimal APIs: the `ControllerBase` helper methods, `ActionResult<T>` conversions, the `TypedResults` equivalents, the ProblemDetails error format with `AddProblemDetails()`, a consistent error shape, returning files and streams, documenting responses with `[ProducesResponseType]`, and the status code for every ClaimsApi operation.

## 1. How a Result Becomes a Response

An action or handler returns a **result object** that knows how to write itself to the response: status code, headers, body.

| Style | Result type | Executed by |
| --- | --- | --- |
| Controllers | `IActionResult` (`OkObjectResult`, `NotFoundResult`, `CreatedAtActionResult`...) | MVC: output formatters + content negotiation |
| Minimal APIs (also usable in controllers) | `IResult` (`Ok<T>`, `NotFound`, `Created<T>`...) | The result itself writes JSON |

Returning a plain object (`ClaimDto`) means **200 OK** with JSON. Returning `null` from a controller action gives **204 No Content** (the `HttpNoContentOutputFormatter`), which surprises people; return `NotFound()` explicitly instead.

## 2. ControllerBase Helper Methods

| Helper | Status | Body | Typical ClaimsApi use |
| --- | --- | --- | --- |
| `Ok()` / `Ok(value)` | 200 | Optional value | GET a claim; approve returns updated claim |
| `Created(uri, value)` | 201 | Value + `Location: uri` | When you build the URL yourself |
| `CreatedAtAction(action, routeValues, value)` | 201 | Value + generated `Location` | POST `/api/claims` |
| `CreatedAtRoute(routeName, routeValues, value)` | 201 | Value + generated `Location` | POST when target is in another controller or named |
| `Accepted()` / `AcceptedAtAction(...)` | 202 | Optional status URL | Bulk import queued for background work |
| `NoContent()` | 204 | None | PUT, DELETE |
| `BadRequest()` / `BadRequest(error)` | 400 | Optional (ProblemDetails with `[ApiController]`) | Invalid input not caught by validation |
| `Unauthorized()` | 401 | None | Rare in actions; auth middleware does this |
| `Forbid()` | 403 (via auth handler) | None | Resource-based authorization failure |
| `NotFound()` / `NotFound(value)` | 404 | ProblemDetails or value | Claim id does not exist |
| `Conflict()` / `Conflict(error)` | 409 | Optional | Approving a non-Pending claim |
| `UnprocessableEntity(error)` | 422 | Optional | Business rule violation if you use 422 |
| `StatusCode(code)` / `StatusCode(code, value)` | Any | Optional | 503, 429 or anything without a helper |
| `Problem(detail, instance, statusCode, title, type)` | 500 by default | ProblemDetails | Custom errors in standard format |
| `ValidationProblem(modelState)` | 400 by default | ValidationProblemDetails | Manual validation errors |
| `File(...)`, `PhysicalFile(...)` | 200 | File content | CSV export, documents |
| `Redirect(url)`, `RedirectToAction(...)` | 302 | None | Rare in APIs |

```csharp
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
{
    var claim = await claims.GetByIdAsync(id, ct);
    if (claim is null) return NotFound();
    return Ok(claim);
}

[HttpPost]
public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest request, CancellationToken ct)
{
    var created = await claims.CreateAsync(request, ct);
    return CreatedAtAction(nameof(GetById), new { id = created.ClaimId }, created);
}

[HttpDelete("{id:int}")]
public async Task<IActionResult> Delete(int id, CancellationToken ct)
    => await claims.DeleteAsync(id, ct) ? NoContent() : NotFound();
```

**Problem() example:**

```csharp
return Problem(
    title: "Approved amount exceeds the claim amount.",
    detail: $"Claim {id} amount is 120000; approved amount 150000 is not allowed.",
    statusCode: StatusCodes.Status422UnprocessableEntity,
    type: "https://claimsapi.example.com/errors/approved-amount-too-high");
```

```http
HTTP/1.1 422 Unprocessable Entity
Content-Type: application/problem+json; charset=utf-8

{
  "type": "https://claimsapi.example.com/errors/approved-amount-too-high",
  "title": "Approved amount exceeds the claim amount.",
  "status": 422,
  "detail": "Claim 1002 amount is 120000; approved amount 150000 is not allowed.",
  "traceId": "00-3e5f...-00"
}
```

## 3. ActionResult<T> and Implicit Conversions

`ActionResult<T>` holds **either** a `T` **or** an `ActionResult`. Two implicit operators make returns natural:

```csharp
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
{
    ClaimDto? claim = await claims.GetByIdAsync(id, ct);
    if (claim is null)
        return NotFound();     // ActionResult        -> ActionResult<ClaimDto>
    return claim;              // ClaimDto            -> ActionResult<ClaimDto> (200 OK)
}
```

| Return | Converted to | Status |
| --- | --- | --- |
| `return claim;` (a `ClaimDto`) | `ObjectResult` with the value | 200 |
| `return NotFound();` | the `NotFoundResult` itself | 404 |
| `return CreatedAtAction(...)` | itself | 201 |

**Benefits over `IActionResult`:** the success type `T` is visible to OpenAPI (no `typeof(ClaimDto)` in an attribute) and the compiler stops you returning the wrong type.

**Interface gotcha:** C# does not allow user-defined conversions from interface types, so this fails to compile:

```csharp
public ActionResult<IEnumerable<ClaimDto>> GetAll()
{
    IEnumerable<ClaimDto> list = claims.Query();
    return list;          // CS0029: cannot convert IEnumerable<ClaimDto> to ActionResult<...>
}
```

Fix: `return Ok(list);`, or use a concrete/read-only type that is a class (`List<ClaimDto>`, an array) as `T`.

## 4. TypedResults Equivalents (Minimal APIs)

| Controller helper | `TypedResults` | Result type |
| --- | --- | --- |
| `Ok(value)` | `TypedResults.Ok(value)` | `Ok<T>` |
| `Created(uri, value)` | `TypedResults.Created(uri, value)` | `Created<T>` |
| `CreatedAtRoute(name, values, value)` | `TypedResults.CreatedAtRoute(value, name, values)` | `CreatedAtRoute<T>` |
| `CreatedAtAction` | none (no actions); use `CreatedAtRoute` with `.WithName(...)` | |
| `Accepted(uri, value)` | `TypedResults.Accepted(uri, value)` | `Accepted<T>` |
| `NoContent()` | `TypedResults.NoContent()` | `NoContent` |
| `BadRequest(error)` | `TypedResults.BadRequest(error)` | `BadRequest<T>` |
| `NotFound()` | `TypedResults.NotFound()` | `NotFound` |
| `Conflict(error)` | `TypedResults.Conflict(error)` | `Conflict<T>` |
| `UnprocessableEntity(error)` | `TypedResults.UnprocessableEntity(error)` | `UnprocessableEntity<T>` |
| `Unauthorized()` / `Forbid()` | `TypedResults.Unauthorized()` / `TypedResults.Forbid()` | |
| `StatusCode(503)` | `TypedResults.StatusCode(503)` | `StatusCodeHttpResult` |
| `Problem(...)` | `TypedResults.Problem(...)` | `ProblemHttpResult` |
| `ValidationProblem(modelState)` | `TypedResults.ValidationProblem(errorsDictionary)` | `ValidationProblem` |
| `File(...)` | `TypedResults.File(...)`, `TypedResults.Stream(...)`, `TypedResults.PhysicalFile(...)` | |

**Note the argument order:** controller `CreatedAtRoute(routeName, routeValues, value)` vs `TypedResults.CreatedAtRoute(value, routeName, routeValues)`.

```csharp
static async Task<Results<Created<ClaimDto>, ValidationProblem>> Create(
    CreateClaimRequest request, IClaimService claims, CancellationToken ct)
{
    if (request.Amount <= 0)
        return TypedResults.ValidationProblem(new Dictionary<string, string[]>
        {
            ["amount"] = ["Amount must be greater than 0."]
        });

    var created = await claims.CreateAsync(request, ct);
    return TypedResults.Created($"/api/claims/{created.ClaimId}", created);
}
```

`TypedResults` also work in controllers (`public Results<Ok<ClaimDto>, NotFound> Get(int id)`), which helps when sharing code between both styles.

## 5. ProblemDetails and AddProblemDetails()

**ProblemDetails** is the standard JSON error format for HTTP APIs, defined in **RFC 9457** (which replaced RFC 7807). Content type: `application/problem+json`.

| Field | Meaning |
| --- | --- |
| `type` | URI identifying the error type (documentation link); defaults to an RFC section for the status |
| `title` | Short, human-readable summary; same for every occurrence of that type |
| `status` | HTTP status code (repeated for convenience) |
| `detail` | Explanation specific to this occurrence |
| `instance` | URI of this specific occurrence (often the request path) |
| extensions | Any extra members: `traceId`, `errors`, `errorCode` |

`ValidationProblemDetails` adds `errors`: a dictionary of field name → messages.

**Where ProblemDetails comes from:**

| Situation | Without `AddProblemDetails()` | With `AddProblemDetails()` |
| --- | --- | --- |
| `[ApiController]` client errors (`NotFound()`, `BadRequest()`, invalid model) | ProblemDetails (via `ProblemDetailsFactory`) | ProblemDetails |
| Unhandled exception with `UseExceptionHandler()` | Empty 500 (or needs a path/handler) | ProblemDetails 500 |
| Empty error responses with `UseStatusCodePages()` | Plain text | ProblemDetails |
| Minimal API binding failures (400) | Empty body | ProblemDetails |
| Developer exception page (Development) | HTML or JSON | ProblemDetails for API clients |

**Setting it up:**

```csharp
builder.Services.AddProblemDetails(options =>
    options.CustomizeProblemDetails = ctx =>
    {
        ctx.ProblemDetails.Instance = $"{ctx.HttpContext.Request.Method} {ctx.HttpContext.Request.Path}";
        ctx.ProblemDetails.Extensions["traceId"] =
            Activity.Current?.Id ?? ctx.HttpContext.TraceIdentifier;
    });

var app = builder.Build();

app.UseExceptionHandler();     // unhandled exceptions -> ProblemDetails 500
app.UseStatusCodePages();      // empty 4xx/5xx bodies -> ProblemDetails
```

```http
GET /api/claims/9999

HTTP/1.1 404 Not Found
Content-Type: application/problem+json; charset=utf-8

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.5",
  "title": "Not Found",
  "status": 404,
  "instance": "GET /api/claims/9999",
  "traceId": "00-84c1...-00"
}
```

**Exceptions:** never return `ex.Message` or stack traces to clients in production. Map known exceptions to status codes in a global handler (`IExceptionHandler`, .NET 8+), covered on the **Error Handling** page.

## 6. A Consistent Error Shape

Clients should handle **one** error format for every endpoint. Rules for ClaimsApi:

1. Every 4xx and 5xx response has a ProblemDetails body (`application/problem+json`).
2. Validation errors use `ValidationProblemDetails` with an `errors` dictionary keyed by camelCase field name.
3. Business rule failures use a stable `type` URI (or an `errorCode` extension) that clients can switch on, not the `title` text.
4. Every error includes `traceId` so support can find the logs.
5. Success responses never contain error flags.

A small helper keeps business errors uniform in controllers:

```csharp
// Controllers/ApiControllerBase.cs
namespace ClaimsApi.Controllers;

[ApiController]
public abstract class ApiControllerBase : ControllerBase
{
    protected ObjectResult BusinessError(int status, string errorCode, string title, string? detail = null)
    {
        var problem = ProblemDetailsFactory.CreateProblemDetails(
            HttpContext, status, title, type: $"https://claimsapi.example.com/errors/{errorCode}", detail: detail);
        problem.Extensions["errorCode"] = errorCode;
        return new ObjectResult(problem) { StatusCode = status, ContentTypes = { "application/problem+json" } };
    }
}

// usage in ClaimsController : ApiControllerBase
return BusinessError(StatusCodes.Status409Conflict, "claim-not-pending",
    "Only a Pending claim can be approved.", $"Claim {id} is Settled.");
```

```json
{
  "type": "https://claimsapi.example.com/errors/claim-not-pending",
  "title": "Only a Pending claim can be approved.",
  "status": 409,
  "detail": "Claim 1001 is Settled.",
  "traceId": "00-5d2a...-00",
  "errorCode": "claim-not-pending"
}
```

Using `ProblemDetailsFactory` (rather than `new ProblemDetails`) means the `traceId` and default `type` are filled in the same way as framework-generated errors.

**Result pattern alternative:** services return a `Result<T>` / error enum (as `ApproveAsync` does with `ClaimActionResult`) and the controller maps it to a status. Many teams prefer this to throwing exceptions for expected business failures.

## 7. Returning Files and Streams Briefly

```csharp
// CSV export of claims
[HttpGet("export")]
public async Task<IActionResult> Export(CancellationToken ct)
{
    var list = await claims.GetAllAsync(ct: ct);
    var csv = new StringBuilder("ClaimId,PolicyNo,Amount,Status\n");
    foreach (var c in list) csv.AppendLine($"{c.ClaimId},{c.PolicyNo},{c.Amount},{c.Status}");
    return File(Encoding.UTF8.GetBytes(csv.ToString()), "text/csv", "claims.csv");
}

// Stream a stored document (does not load it all into memory); supports Range requests
[HttpGet("{id:int}/documents/{name}")]
public IActionResult Document(int id, string name)
{
    var stream = documentStore.OpenRead(id, name);          // Stream; disposed by the framework
    return File(stream, "application/pdf", name, enableRangeProcessing: true);
}
```

| Method | Use |
| --- | --- |
| `File(byte[], contentType, fileDownloadName)` | Small generated content |
| `File(Stream, contentType, fileDownloadName)` | Large or external content; the stream is disposed after writing |
| `PhysicalFile(fullPath, contentType)` | File on disk by absolute path (validate the path!) |
| `TypedResults.File(...)`, `TypedResults.Stream(...)`, `TypedResults.PhysicalFile(...)` | Minimal API equivalents |
| `IAsyncEnumerable<ClaimDto>` return | Streams a JSON array as items are produced |

Setting `fileDownloadName` adds `Content-Disposition: attachment; filename=claims.csv`. Server-Sent Events have a built-in result in .NET 10 (`TypedResults.ServerSentEvents`).

## 8. Documenting Responses with [ProducesResponseType]

OpenAPI generators read the possible responses from metadata. `ActionResult<T>` documents the 200 type automatically; everything else must be declared.

```csharp
[HttpPost("{id:int}/approve")]
[ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]                 // generic form, .NET 8+
[ProducesResponseType<ValidationProblemDetails>(StatusCodes.Status400BadRequest, "application/problem+json")]
[ProducesResponseType(StatusCodes.Status404NotFound)]
[ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict, "application/problem+json")]
public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request, CancellationToken ct)
{ /* ... */ }
```

- Older syntax: `[ProducesResponseType(typeof(ClaimDto), StatusCodes.Status200OK)]`.
- `[Produces("application/json")]` on the controller sets the response content type for all actions.
- `[ProducesDefaultResponseType]` documents a generic error response for undeclared codes.
- API conventions (`[ApiConventionType(typeof(DefaultApiConventions))]`) apply standard response sets by method name (`Get`, `Post`, `Put`, `Delete`); explicit attributes are clearer.
- Minimal APIs: `TypedResults` + `Results<...>` document themselves; otherwise use `.Produces<T>(200)`, `.ProducesProblem(409)`, `.ProducesValidationProblem()`.

The generated OpenAPI fragment (abbreviated):

```json
"responses": {
  "200": { "description": "OK", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/ClaimDto" } } } },
  "400": { "description": "Bad Request", "content": { "application/problem+json": { "schema": { "$ref": "#/components/schemas/HttpValidationProblemDetails" } } } },
  "404": { "description": "Not Found" },
  "409": { "description": "Conflict", "content": { "application/problem+json": { "schema": { "$ref": "#/components/schemas/ProblemDetails" } } } }
}
```

## 9. Choosing the Right Status for Each Claims Operation

| Operation | Success | Failures |
| --- | --- | --- |
| `GET /api/claims` | 200 + array (empty array if none) | 400 bad filter value |
| `GET /api/claims/{id}` | 200 + claim | 404 unknown id |
| `POST /api/claims` | 201 + `Location` + claim | 400 invalid body (amount ≤ 0, claim date outside policy period); 404 or 400 if `policyId`/`hospitalId` does not exist; 415 not JSON |
| `PUT /api/claims/{id}` | 204 (or 200 + claim) | 400 invalid body; 404 unknown id; 409 claim not editable (already Settled); 412 ETag mismatch |
| `PATCH /api/claims/{id}` | 204 (or 200 + claim) | 400 invalid patch document; 404; 409 |
| `DELETE /api/claims/{id}` | 204 | 404 unknown id; 409 claim already Settled (cannot delete) |
| `POST /api/claims/{id}/approve` | 200 + updated claim | 400/422 approved amount ≤ 0 or > amount; 404; 409 not Pending; 401 not logged in; 403 not ClaimsOfficer/Admin |
| `POST /api/claims/{id}/reject` | 200 + updated claim | 404; 409 not Pending; 401; 403 |
| `GET /api/policies/{policyId}/claims` | 200 + array (possibly empty) | 404 unknown policy |
| `GET /api/hospitals` | 200 + array (cacheable) | |
| `GET /api/patients/{id}` | 200 + patient | 404; 403 if the user may not see this patient |
| Bulk import `POST /api/claims/import` | 202 + `Location` of a status endpoint | 400; 413 payload too large |
| Any endpoint | | 429 rate limited; 500 unhandled error; 503 database down |

**Rules of thumb**

- Missing resource → 404. Wrong state → 409. Bad input → 400 (or 422 for business rules, if your team uses it; be consistent).
- Create → 201 with `Location`. Delete/no body → 204. Long-running → 202.
- Use the same choices on every controller; document them with `[ProducesResponseType]`.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Results write the response; returning an object means 200 JSON; returning `null` from a controller gives 204.
- Use the helper that matches the status: `Ok`, `CreatedAtAction`, `NoContent`, `NotFound`, `Conflict`, `Problem`, `ValidationProblem`.
- `ActionResult<T>` allows `return dto;` and `return NotFound();`; implicit conversion does not work from interface types.
- `TypedResults` are the strongly typed minimal API equivalents; `CreatedAtRoute` argument order differs.
- ProblemDetails (RFC 9457, `application/problem+json`) is the standard error body; `AddProblemDetails()` applies it to exceptions, status code pages and binding errors.
- Keep one error shape everywhere: ProblemDetails + `traceId` + stable `type`/`errorCode`.
- Return files with `File(...)`; pass a `Stream` for large content and enable range processing.
- Document every non-200 response with `[ProducesResponseType]` or `TypedResults` unions.

**Cheat sheet**

```csharp
return Ok(dto);                                               // 200
return CreatedAtAction(nameof(GetById), new { id }, dto);     // 201 + Location
return Accepted();                                            // 202
return NoContent();                                           // 204
return BadRequest();  return ValidationProblem(ModelState);   // 400
return NotFound();                                            // 404
return Conflict(new ProblemDetails { Title = "Only a Pending claim can be approved.", Status = 409 });
return UnprocessableEntity();                                 // 422
return StatusCode(503);                                       // anything
return Problem(title: "...", statusCode: 422, type: "https://.../errors/x");
return File(bytes, "text/csv", "claims.csv");

TypedResults.Ok(dto); TypedResults.CreatedAtRoute(dto, "GetClaimById", new { id });
TypedResults.NotFound(); TypedResults.ValidationProblem(errors); TypedResults.Problem(...);

builder.Services.AddProblemDetails();  app.UseExceptionHandler();  app.UseStatusCodePages();
[ProducesResponseType<ClaimDto>(200)] [ProducesResponseType(404)]
```

**Checklist**

- [ ] Use every common `ControllerBase` helper and know its status code
- [ ] Return `ActionResult<T>` and explain the implicit conversions and the interface gotcha
- [ ] Write the same endpoint with `TypedResults` and a `Results<...>` union
- [ ] Describe the ProblemDetails fields and RFC 9457
- [ ] Register `AddProblemDetails()` with `traceId` and `instance` customisation
- [ ] Build a consistent business-error helper using `ProblemDetailsFactory`
- [ ] Return a CSV file and a streamed document
- [ ] Document responses with `[ProducesResponseType]` and check the OpenAPI output
- [ ] Fill in the status code table for every ClaimsApi endpoint from memory

**Interview questions (short answers)**

1. **`Ok()` vs returning the object directly?** Both give 200 with the serialized object; `Ok()` is needed when the return type is `IActionResult`.
2. **What does `CreatedAtAction` do?** Returns 201 with the created object and a `Location` header built from an action name and route values.
3. **When do you return 204?** When the operation succeeded and there is no body, typically PUT or DELETE.
4. **What happens if a controller action returns `null`?** By default a 204 No Content response, not 404.
5. **What is `ActionResult<T>`?** A wrapper that can hold either a `T` (200) or any `ActionResult`, with implicit conversions from both.
6. **Why can't you `return list;` from `ActionResult<IEnumerable<T>>`?** C# forbids user-defined implicit conversions from interface types; use `Ok(list)` or a concrete type.
7. **`Results` vs `TypedResults`?** `TypedResults` returns concrete types that carry OpenAPI metadata and are easier to test; `Results` returns `IResult`.
8. **What is ProblemDetails?** A standard JSON error format (RFC 9457) with `type`, `title`, `status`, `detail`, `instance` and extension members.
9. **What does `AddProblemDetails()` do?** Registers `IProblemDetailsService` so exception handling, status code pages and other framework errors produce ProblemDetails bodies.
10. **`Problem()` vs `ValidationProblem()`?** `Problem` creates a general ProblemDetails (500 by default); `ValidationProblem` creates `ValidationProblemDetails` with field errors (400 by default).
11. **Why use `[ProducesResponseType]`?** To document possible status codes and body types so OpenAPI and generated clients are accurate.
12. **How do you return a file?** `File(bytes or stream, contentType, downloadName)`, or `PhysicalFile` for disk paths; `TypedResults.File/Stream` in minimal APIs.
13. **Which status for approving a claim that is already Settled?** 409 Conflict: the request is valid but conflicts with the claim's current state.
14. **Should you return 200 with an error flag in the body?** No; use the correct 4xx/5xx status with a ProblemDetails body.
15. **What status does a queued long-running operation return?** 202 Accepted, usually with a `Location` to poll for status.
