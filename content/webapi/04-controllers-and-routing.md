# Controllers & Routing

How controller-based APIs are written in ASP.NET Core: `ControllerBase`, what `[ApiController]` adds, attribute routing with templates and constraints, route names and `CreatedAtAction`, action return types, and the full `ClaimsController` and `PoliciesController` for ClaimsApi.

## 1. ControllerBase vs Controller

A **controller** is a class that groups related **actions** (public methods that handle requests).

| Base class | Namespace | Adds | Use for |
| --- | --- | --- | --- |
| `ControllerBase` | `Microsoft.AspNetCore.Mvc` | `HttpContext`, `Request`, `Response`, `User`, `ModelState`, `Url` and result helpers (`Ok`, `NotFound`, `CreatedAtAction`, `Problem`...) | **APIs** |
| `Controller` | same | Everything in `ControllerBase` + views: `View()`, `PartialView()`, `ViewBag`, `ViewData`, `TempData` | MVC sites with Razor views |

Use `ControllerBase` for APIs; inheriting from `Controller` only adds view features you will not use.

**How ASP.NET Core finds controllers:** a public, non-abstract class that derives from `ControllerBase` (or ends in `Controller`, or has `[Controller]`). Registration needs two lines:

```csharp
builder.Services.AddControllers();   // services for controllers (no views)
// ...
app.MapControllers();                // map attribute-routed controller actions
```

| Registration | Includes |
| --- | --- |
| `AddControllers()` | Controllers, model binding, validation, formatters, filters (APIs) |
| `AddControllersWithViews()` | + Razor views (MVC) |
| `AddMvc()` | + Razor Pages (everything) |

Controllers are **created per request** and get their dependencies via constructor injection (primary constructors keep this short).

## 2. What [ApiController] Does

`[ApiController]` on a controller (or the assembly) turns on API-friendly behaviours:

| Behaviour | Without `[ApiController]` | With `[ApiController]` |
| --- | --- | --- |
| **Attribute routing required** | Conventional routes allowed | Actions must have attribute routes |
| **Automatic HTTP 400** | You must check `if (!ModelState.IsValid)` yourself | Invalid model state returns 400 `ValidationProblemDetails` before the action runs |
| **Binding source inference** | Complex types come from form/query | Complex types → `[FromBody]`, route-named params → `[FromRoute]`, `IFormFile` → `[FromForm]`, DI-registered types → `[FromServices]`, others → `[FromQuery]` |
| **Multipart/form-data inference** | | `IFormFile` parameters infer `multipart/form-data` |
| **ProblemDetails for errors** | `NotFound()` gives an empty 404 | Client error results (4xx) get a ProblemDetails body |
| **415 for wrong content type** | | Body in an unsupported format returns 415 |

**Automatic 400 example**

```http
POST /api/claims
Content-Type: application/json

{"policyId":1,"hospitalId":1,"claimDate":"not-a-date","amount":18000}

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json; charset=utf-8

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "$.claimDate": ["The JSON value could not be converted to System.DateOnly. Path: $.claimDate | LineNumber: 0 | BytePositionInLine: 50."],
    "request": ["The request field is required."]
  },
  "traceId": "00-9b2c...-00"
}
```

**Apply to all controllers at once:**

```csharp
[assembly: ApiController]    // e.g. at the top of Program.cs
```

**Customising the behaviour:**

```csharp
builder.Services.AddControllers()
    .ConfigureApiBehaviorOptions(o =>
    {
        // o.SuppressModelStateInvalidFilter = true;   // handle ModelState yourself
        // o.SuppressInferBindingSourcesForParameters = true;
        o.InvalidModelStateResponseFactory = ctx =>
            new BadRequestObjectResult(new ValidationProblemDetails(ctx.ModelState)
            {
                Title = "Claim request is invalid",
                Status = StatusCodes.Status400BadRequest
            });
    });
```

## 3. Attribute Routing Basics

```csharp
[ApiController]
[Route("api/[controller]")]                  // class-level prefix
public class ClaimsController : ControllerBase
{
    [HttpGet]                    public IActionResult GetAll()        => Ok();   // GET  api/claims
    [HttpGet("{id:int}")]        public IActionResult GetById(int id) => Ok();   // GET  api/claims/1001
    [HttpPost]                   public IActionResult Create()        => Ok();   // POST api/claims
    [HttpPost("{id:int}/approve")] public IActionResult Approve(int id) => Ok(); // POST api/claims/1001/approve
}
```

**Tokens** replaced in templates:

| Token | Replaced with | Example |
| --- | --- | --- |
| `[controller]` | Class name without `Controller` suffix | `ClaimsController` → `Claims` |
| `[action]` | Action method name (without `Async` suffix by default) | `GetById` |
| `[area]` | Area name | rarely used in APIs |

URLs are **case-insensitive** when matching, so `/api/Claims` and `/api/claims` both match. To *generate* lowercase URLs (in `Location` headers, for example):

```csharp
builder.Services.AddRouting(o => o.LowercaseUrls = true);
```

Many teams write the literal route instead of `[controller]` (`[Route("api/claims")]`) so that renaming the class never changes the public URL.

**Combining routes:** the action template is appended to the controller template. A template starting with `/` or `~/` **ignores** the controller prefix:

```csharp
[HttpGet("/api/patients/{patientId:int}/claims")]   // absolute route, ignores api/claims
public IActionResult GetForPatient(int patientId) => Ok();
```

**HTTP verb attributes**

| Attribute | Method |
| --- | --- |
| `[HttpGet]`, `[HttpGet("template")]` | GET |
| `[HttpPost]` | POST |
| `[HttpPut]` | PUT |
| `[HttpPatch]` | PATCH |
| `[HttpDelete]` | DELETE |
| `[HttpHead]`, `[HttpOptions]` | HEAD, OPTIONS |
| `[AcceptVerbs("GET", "HEAD")]` | Several methods on one action |

`[Route]` on an action without a verb attribute matches **all** methods; always add a verb attribute for APIs (and OpenAPI generation needs it).

## 4. Route Templates, Parameters, Optional Values and Defaults

| Template | Matches | Notes |
| --- | --- | --- |
| `{id}` | `/api/claims/1001`, `/api/claims/abc` | Required parameter, any value |
| `{id:int}` | `/api/claims/1001` only | Constrained |
| `{page?}` | `/api/claims` and `/api/claims/2` | Optional: parameter must be nullable or have a default |
| `{page=1}` | `/api/claims` (page = 1) | Default value |
| `{**path}` / `{*path}` | `/files/a/b/c` | Catch-all (rest of the path) |
| `{policyId:int}/claims` | `/api/policies/1/claims` | Literal segments mixed with parameters |
| `{from}-{to}` | `/2025-01-01-2025-12-31` | Complex segment; avoid when possible |

```csharp
[HttpGet("by-year/{year:int=2025}")]                // GET api/claims/by-year  -> year = 2025
public IActionResult ByYear(int year) => Ok(year);

[HttpGet("search/{status?}")]                        // GET api/claims/search  or  /search/Pending
public IActionResult Search(string? status) => Ok(status);
```

Route values bind to parameters **by name** (case-insensitive). `{id}` binds to `int id`.

**Route vs query:** identity goes in the route (`/api/claims/1001`); optional filters, sorting and paging go in the query (`/api/claims?status=Pending&page=2`). Query parameters need no template; they bind automatically by name.

## 5. Route Constraints

Constraints restrict what a parameter matches. If a constraint fails, that route does not match and routing tries others; if nothing matches you get **404** (not 400).

| Constraint | Example | Matches |
| --- | --- | --- |
| `int` | `{id:int}` | `1001`, `-5` |
| `long`, `decimal`, `double`, `float` | `{amount:decimal}` | `45000.50` |
| `bool` | `{active:bool}` | `true`, `FALSE` |
| `guid` | `{id:guid}` | `7c9e6679-7425-40de-944b-e07fc1f90ae7` |
| `datetime` | `{date:datetime}` | `2025-05-10` |
| `min(n)`, `max(n)`, `range(a,b)` | `{id:int:min(1)}` | `1` and above |
| `length(n)`, `minlength(n)`, `maxlength(n)`, `length(a,b)` | `{policyNo:length(8)}` | `POL-1001` |
| `alpha` | `{city:alpha}` | `Pune` (letters only) |
| `regex(expr)` | `{policyNo:regex(^POL-\\d{{4}}$)}` | `POL-1001` |
| `required` | `{name:required}` | Any non-empty value |
| `nonfile` | `{slug:nonfile}` | Not a file name like `logo.png` |

Combine with `:` → `{id:int:min(1000)}`.

**Regex in templates:** `{` and `}` must be doubled (`{{4}}`) and `\` escaped in normal C# strings. Use a verbatim string to reduce noise:

```csharp
[HttpGet(@"by-number/{policyNo:regex(^POL-\d{{4}}$)}")]
public IActionResult GetByPolicyNo(string policyNo) => Ok(policyNo);
```

**Constraints are for routing, not validation.** `{id:int}` lets `/api/claims/abc` fall through to 404 and disambiguates `/{id:int}` from `/{name}`. To give the client a helpful 400 ("amount must be positive"), use validation (see the **Validation** page).

**Custom constraint:**

```csharp
public class ClaimIdConstraint : IRouteConstraint
{
    public bool Match(HttpContext? httpContext, IRouter? route, string routeKey,
                      RouteValueDictionary values, RouteDirection routeDirection)
        => values.TryGetValue(routeKey, out var v)
           && int.TryParse(Convert.ToString(v), out var id)
           && id is >= 1000 and <= 999_999;
}

builder.Services.AddRouting(o => o.ConstraintMap["claimId"] = typeof(ClaimIdConstraint));
// [HttpGet("{id:claimId}")]
```

## 6. Action Names, Route Names and CreatedAtAction

After a POST you return **201 Created** with a `Location` header. ASP.NET Core generates that URL from routing information, either by **action** or by **route name**.

```csharp
[HttpGet("{id:int}", Name = "GetClaimById")]          // route name
public ActionResult<ClaimDto> GetById(int id) { /* ... */ }

[HttpPost]
public ActionResult<ClaimDto> Create(CreateClaimRequest request)
{
    var created = /* ... */;
    // By action name: same controller, action "GetById", route value id
    return CreatedAtAction(nameof(GetById), new { id = created.ClaimId }, created);
    // By route name:
    // return CreatedAtRoute("GetClaimById", new { id = created.ClaimId }, created);
}
```

```http
HTTP/1.1 201 Created
Location: http://localhost:5080/api/claims/1008
Content-Type: application/json; charset=utf-8

{"claimId":1008,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-10-01","amount":18000,"approvedAmount":null,"status":"Pending"}
```

**The Async suffix trap:** `MvcOptions.SuppressAsyncSuffixInActionNames` is `true` by default, so an action method `GetByIdAsync` is registered with action name **`GetById`**. `CreatedAtAction(nameof(GetByIdAsync), ...)` then throws *"No route matches the supplied values"*. Fixes: name actions without `Async`, use `CreatedAtAction("GetById", ...)`, use a route name, or set the option to `false`.

**Route names must be unique** across the whole app. **`[ActionName("...")]`** changes the action name used by link generation and the `[action]` token.

**Other link generation:** `Url.Action(nameof(GetById), new { id })`, `Url.RouteUrl("GetClaimById", new { id })`, or inject `LinkGenerator` in services.

## 7. Conventional vs Attribute Routing

| | Conventional routing | Attribute routing |
| --- | --- | --- |
| Defined in | `Program.cs`, one pattern for many controllers | Attributes on each controller/action |
| Example | `app.MapControllerRoute("default", "{controller=Home}/{action=Index}/{id?}")` | `[Route("api/claims")]` + `[HttpGet("{id:int}")]` |
| URL shape | Driven by class/method names | Explicit, any shape |
| HTTP method | Not part of the pattern | `[HttpGet]`, `[HttpPost]`... |
| Typical use | MVC websites | **Web APIs** (required by `[ApiController]`) |

APIs use attribute routing because resource URLs (`/api/policies/1/claims`) and verb-based matching do not fit the `{controller}/{action}/{id}` pattern.

**Ambiguous routes:** two actions matching the same URL and method throw `AmbiguousMatchException` at request time. Fix with constraints (`{id:int}` vs `{policyNo}`), different literals, or different verbs.

**Route precedence:** literal segments beat parameters, constrained parameters beat unconstrained ones, and more specific templates win. `[Route(..., Order = n)]` exists but is rarely needed.

## 8. Action Return Types

| Return type | Example | Pros | Cons |
| --- | --- | --- | --- |
| Concrete type | `ClaimDto Get()` | Simplest; always 200 | Cannot return 404/400 (except by throwing) |
| `IActionResult` | `return Ok(dto); return NotFound();` | Any status code | No compile-time type for OpenAPI; need `[ProducesResponseType(typeof(ClaimDto), 200)]` |
| **`ActionResult<T>`** | `return dto;` or `return NotFound();` | Type known for OpenAPI and any status; implicit conversion from `T` | Does not work with interfaces as `T` for the implicit conversion (`IEnumerable<T>` needs `Ok(...)` or a concrete list) |
| `Task<ActionResult<T>>` | async version | Use for any I/O | |
| `IResult` / `Results<...>` | `TypedResults.Ok(dto)` | Same results as minimal APIs; also allowed in controllers | Less common in controllers |
| `IAsyncEnumerable<T>` | Stream results | Rows written as they are read | |

**Rule for ClaimsApi:** use `ActionResult<T>` (or `Task<ActionResult<T>>`) for actions that return data, and `IActionResult` for actions that return no body (`NoContent()`).

```csharp
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
{
    var claim = await claims.GetByIdAsync(id, ct);
    if (claim is null) return NotFound();
    return claim;                 // implicit ActionResult<ClaimDto> -> 200 OK
}
```

The **Returning Responses & Status Codes** page covers all helper methods in detail.

## 9. The Full ClaimsController Skeleton

The service (in-memory version for now; EF Core replaces it later):

```csharp
// Services/IClaimService.cs
namespace ClaimsApi.Services;

public enum ClaimActionResult { Ok, NotFound, InvalidState, InvalidAmount }

public interface IClaimService
{
    Task<IReadOnlyList<ClaimDto>> GetAllAsync(ClaimStatus? status = null, CancellationToken ct = default);
    Task<IReadOnlyList<ClaimDto>> GetByPolicyAsync(int policyId, CancellationToken ct = default);
    Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default);
    Task<ClaimDto> CreateAsync(CreateClaimRequest request, CancellationToken ct = default);
    Task<bool> UpdateAsync(int id, UpdateClaimRequest request, CancellationToken ct = default);
    Task<bool> DeleteAsync(int id, CancellationToken ct = default);
    Task<(ClaimActionResult Result, ClaimDto? Claim)> ApproveAsync(int id, decimal approvedAmount, CancellationToken ct = default);
    Task<(ClaimActionResult Result, ClaimDto? Claim)> RejectAsync(int id, CancellationToken ct = default);
}
```

The controller:

```csharp
// Controllers/ClaimsController.cs
using ClaimsApi.Dtos;
using ClaimsApi.Models;
using ClaimsApi.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaimsApi.Controllers;

[ApiController]
[Route("api/claims")]
[Produces("application/json")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    // GET api/claims?status=Pending
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ClaimDto>>> GetAll(
        [FromQuery] ClaimStatus? status, CancellationToken ct)
        => Ok(await claims.GetAllAsync(status, ct));

    // GET api/claims/1001
    [HttpGet("{id:int}", Name = "GetClaimById")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
    {
        var claim = await claims.GetByIdAsync(id, ct);
        return claim is null ? NotFound() : claim;
    }

    // POST api/claims
    [HttpPost]
    public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest request, CancellationToken ct)
    {
        var created = await claims.CreateAsync(request, ct);
        return CreatedAtAction(nameof(GetById), new { id = created.ClaimId }, created);
    }

    // PUT api/claims/1002
    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, UpdateClaimRequest request, CancellationToken ct)
        => await claims.UpdateAsync(id, request, ct) ? NoContent() : NotFound();

    // DELETE api/claims/1002
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
        => await claims.DeleteAsync(id, ct) ? NoContent() : NotFound();

    // POST api/claims/1002/approve
    [HttpPost("{id:int}/approve")]
    public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request, CancellationToken ct)
    {
        var (result, claim) = await claims.ApproveAsync(id, request.ApprovedAmount, ct);
        return result switch
        {
            ClaimActionResult.Ok            => claim!,
            ClaimActionResult.NotFound      => NotFound(),
            ClaimActionResult.InvalidState  => Conflict(new ProblemDetails
                                               { Title = "Only a Pending claim can be approved.", Status = 409 }),
            ClaimActionResult.InvalidAmount => ValidationProblem(new ValidationProblemDetails(
                                               new Dictionary<string, string[]>
                                               { ["ApprovedAmount"] = ["Must be > 0 and <= the claim amount."] })),
            _ => Problem()
        };
    }

    // POST api/claims/1002/reject
    [HttpPost("{id:int}/reject")]
    public async Task<ActionResult<ClaimDto>> Reject(int id, CancellationToken ct)
    {
        var (result, claim) = await claims.RejectAsync(id, ct);
        return result switch
        {
            ClaimActionResult.Ok           => claim!,
            ClaimActionResult.NotFound     => NotFound(),
            ClaimActionResult.InvalidState => Conflict(new ProblemDetails
                                              { Title = "Only a Pending claim can be rejected.", Status = 409 }),
            _ => Problem()
        };
    }
}
```

PATCH (`[HttpPatch("{id:int}")]` with `JsonPatchDocument<UpdateClaimRequest>`) is covered on its own page later in this section.

Requests and responses:

```http
POST /api/claims/1002/approve
Content-Type: application/json

{"approvedAmount":100000}

HTTP/1.1 200 OK
{"claimId":1002,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline","claimDate":"2025-09-02","amount":120000,"approvedAmount":100000,"status":"Approved"}
```

```http
POST /api/claims/1001/approve
Content-Type: application/json

{"approvedAmount":40000}

HTTP/1.1 409 Conflict
Content-Type: application/problem+json; charset=utf-8

{"title":"Only a Pending claim can be approved.","status":409}
```

## 10. Nested Routes: PoliciesController

Claims belong to policies, so "claims of policy 1" is a nested route. It lives in `PoliciesController` because the URL starts with `/api/policies`.

```csharp
// Controllers/PoliciesController.cs
namespace ClaimsApi.Controllers;

[ApiController]
[Route("api/policies")]
public class PoliciesController(IClaimService claims) : ControllerBase
{
    // GET api/policies/1/claims
    [HttpGet("{policyId:int}/claims")]
    public async Task<ActionResult<IReadOnlyList<ClaimDto>>> GetClaims(int policyId, CancellationToken ct)
    {
        var list = await claims.GetByPolicyAsync(policyId, ct);
        return Ok(list);       // empty list -> 200 []; return 404 only if the policy itself does not exist
    }
}
```

```http
GET /api/policies/1/claims

HTTP/1.1 200 OK
[
  {"claimId":1001,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-05-10","amount":45000,"approvedAmount":40000,"status":"Settled"},
  {"claimId":1002,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline","claimDate":"2025-09-02","amount":120000,"approvedAmount":null,"status":"Pending"}
]
```

**Empty collection vs 404:** a policy that exists with no claims returns `200 []`. Return 404 only when the parent (`policyId`) does not exist.

An alternative is a controller per nested resource with the parent in its prefix:

```csharp
[ApiController]
[Route("api/policies/{policyId:int}/claims")]
public class PolicyClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ClaimDto>>> Get(int policyId, CancellationToken ct)
        => Ok(await claims.GetByPolicyAsync(policyId, ct));
}
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- API controllers derive from `ControllerBase`; `Controller` adds view support you do not need.
- `[ApiController]` enforces attribute routing, returns automatic 400 for invalid models, infers binding sources and produces ProblemDetails for errors.
- `AddControllers()` registers controller services; `MapControllers()` maps attribute routes.
- `[Route("api/[controller]")]` on the class plus verb attributes on actions; templates combine; a leading `/` makes an action route absolute.
- Route constraints (`{id:int}`) affect matching only; a failed constraint gives 404. Use validation for 400 errors.
- `CreatedAtAction(nameof(GetById), new { id }, dto)` returns 201 with a `Location` header. Watch the Async suffix trap.
- Prefer `ActionResult<T>` for data-returning actions; `IActionResult` for no-content actions.
- Keep controllers thin: bind, call the service, map the result to a status code.

**Cheat sheet**

```csharp
[ApiController]
[Route("api/claims")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet]                               // GET    api/claims?status=Pending
    [HttpGet("{id:int}", Name = "GetClaimById")]  // GET api/claims/1001
    [HttpPost]                              // POST   api/claims -> CreatedAtAction(nameof(GetById), new { id }, dto)
    [HttpPut("{id:int}")]                   // PUT    -> NoContent() / NotFound()
    [HttpDelete("{id:int}")]                // DELETE -> NoContent() / NotFound()
    [HttpPost("{id:int}/approve")]          // action sub-resource
    [HttpGet("/api/policies/{policyId:int}/claims")]   // absolute route
}
// Constraints: int long decimal bool guid datetime min() max() range() length() alpha regex() required
// Optional {page?}  default {page=1}  catch-all {**path}
builder.Services.AddControllers();  app.MapControllers();
builder.Services.AddRouting(o => o.LowercaseUrls = true);
```

**Checklist**

- [ ] Explain `ControllerBase` vs `Controller`
- [ ] List every behaviour `[ApiController]` adds
- [ ] Write routes with `[Route]`, verb attributes and tokens
- [ ] Use optional parameters, defaults and catch-all segments
- [ ] Apply constraints (`int`, `min`, `regex`) and explain why they return 404 not 400
- [ ] Return 201 with `CreatedAtAction` and avoid the Async suffix trap
- [ ] Choose between `IActionResult`, `ActionResult<T>` and concrete types
- [ ] Build the full `ClaimsController` with approve/reject actions
- [ ] Add the nested `GET /api/policies/{policyId}/claims` route

**Interview questions (short answers)**

1. **`ControllerBase` vs `Controller`?** `ControllerBase` has everything for APIs; `Controller` adds view support (Razor views, ViewBag, TempData).
2. **What does `[ApiController]` do?** Requires attribute routing, auto-returns 400 on invalid model state, infers binding sources, returns ProblemDetails for client errors.
3. **How do you disable the automatic 400?** `ConfigureApiBehaviorOptions(o => o.SuppressModelStateInvalidFilter = true)`.
4. **Attribute vs conventional routing?** Attribute routing defines routes per action with attributes (used for APIs); conventional routing uses a central pattern like `{controller}/{action}/{id?}` (used for MVC sites).
5. **What does `[controller]` in a route mean?** It is replaced by the controller class name without the `Controller` suffix.
6. **What happens when a route constraint fails?** The route does not match, so the request typically ends in 404.
7. **Should route constraints be used for input validation?** No; they are for disambiguating routes. Use model validation to return 400 with messages.
8. **What does `CreatedAtAction` return?** A 201 Created response with a `Location` header generated from the target action and route values, plus the body.
9. **Why might `CreatedAtAction(nameof(GetByIdAsync), ...)` fail?** The Async suffix is removed from action names by default, so no action called `GetByIdAsync` exists for link generation.
10. **`IActionResult` vs `ActionResult<T>`?** `ActionResult<T>` also declares the success type, allowing `return dto;` and better OpenAPI metadata.
11. **How do you make a route ignore the controller prefix?** Start the action template with `/` or `~/`.
12. **What causes `AmbiguousMatchException`?** Two endpoints matching the same path and method; fix with constraints or different templates.
13. **Are controllers singletons?** No; a new controller instance is created for each request.
14. **Should an empty child collection return 404?** No; return 200 with an empty array. Use 404 only if the parent resource does not exist.
