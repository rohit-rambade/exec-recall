# Validation

How ClaimsApi rejects bad input before it reaches the database: data annotations on request DTOs, the automatic 400 response from `[ApiController]`, the built-in minimal API validation in .NET 10, FluentValidation (including async rules that use the `ClaimsDbContext`), and where business-rule validation belongs.

## 1. Why Validate, and Where

Every request body, route value and query string comes from an untrusted client. Validation answers two different questions:

| Kind | Question | Example in ClaimsApi | Where it lives | Typical status |
| --- | --- | --- | --- | --- |
| **Input (shape) validation** | Is this request well-formed? | `Amount` is missing or negative, `ClaimDate` is not a date | DTO attributes or validators, runs before the action | `400 Bad Request` |
| **Business-rule validation** | Is this allowed right now, given the data? | `ClaimDate` outside the policy period; approving a claim that is not `Pending` | Service layer (or an async validator that reads the DB) | `422 Unprocessable Entity` or `409 Conflict` |

Rules of thumb:

- Validate **at the edge** (the DTO) so the controller and service can assume well-formed data.
- Validate **DTOs, not entities**. Entities (`Claim`, `Policy`) model the database; request DTOs (`CreateClaimRequest`) model what the client may send.
- The database is the last line of defence (`CHECK`, `FOREIGN KEY`, `NOT NULL`), not the first. A constraint violation becomes a 500 unless you translate it.
- Never trust client-side validation alone. It is a UX feature; the API must re-check everything.

## 2. Data Annotations on Request DTOs

`System.ComponentModel.DataAnnotations` attributes are the built-in way to declare rules.

| Attribute | Rule | Example |
| --- | --- | --- |
| `[Required]` | Value must be present (not null; for strings, not empty by default) | `[Required] string PolicyNo` |
| `[Range(min, max)]` | Numeric (or comparable) range, inclusive | `[Range(1, 10_000_000)] decimal Amount` |
| `[StringLength(max, MinimumLength = n)]` | String length | `[StringLength(20, MinimumLength = 3)]` |
| `[MinLength]` / `[MaxLength]` | String or collection length | `[MaxLength(50)] List<int> Ids` |
| `[RegularExpression(pattern)]` | Must match a regex | `[RegularExpression(@"^POL-\d{4}$")]` |
| `[EmailAddress]`, `[Phone]`, `[Url]` | Format checks | `[EmailAddress] string Email` |
| `[Compare("Other")]` | Equals another property | Password confirmation |
| `[AllowedValues]`, `[DeniedValues]`, `[Base64String]`, `[Length]` | Newer attributes (.NET 8+) | `[AllowedValues("Pending", "Approved")]` |

**Annotated request DTOs.** With positional records, put the attributes on the constructor parameters. MVC model validation reads attributes from record constructor parameters.

```csharp
namespace ClaimsApi.Dtos;

using System.ComponentModel.DataAnnotations;

public record CreateClaimRequest(
    [Range(1, int.MaxValue, ErrorMessage = "PolicyId must be a positive number.")]
    int PolicyId,

    [Range(1, int.MaxValue)]
    int HospitalId,

    [Required]
    DateOnly ClaimDate,

    [Range(typeof(decimal), "0.01", "10000000", ErrorMessage = "Amount must be between 0.01 and 10,000,000.")]
    decimal Amount);

public record ApproveClaimRequest(
    [Range(typeof(decimal), "0.01", "10000000")] decimal ApprovedAmount);
```

**Gotcha: `[Required]` on value types.** `int`, `decimal` and `DateOnly` always have a value (`0`, `0m`, `0001-01-01`), so `[Required]` never fails for them once the JSON is deserialized. If "missing" must be an error, either make the property nullable (`decimal? Amount` with `[Required]`) or use a range that excludes the default (`[Range(0.01, ...)]`). With `[ApiController]` and System.Text.Json, a JSON property that is absent simply leaves the default value.

A class-style DTO with more string rules (for example, a hospital registration request):

```csharp
public class CreateHospitalRequest
{
    [Required, StringLength(50, MinimumLength = 2)]
    public required string Name { get; init; }

    [Required, StringLength(50)]
    [RegularExpression(@"^[A-Za-z ]+$", ErrorMessage = "City may contain letters and spaces only.")]
    public required string City { get; init; }
}
```

## 3. Custom Attributes and IValidatableObject

### Custom ValidationAttribute

Write one when a single-property rule is reused across DTOs.

```csharp
namespace ClaimsApi.Validators;

using System.ComponentModel.DataAnnotations;

[AttributeUsage(AttributeTargets.Property | AttributeTargets.Parameter)]
public sealed class NotInFutureAttribute : ValidationAttribute
{
    protected override ValidationResult? IsValid(object? value, ValidationContext context)
    {
        if (value is DateOnly date && date > DateOnly.FromDateTime(DateTime.UtcNow))
            return new ValidationResult(
                ErrorMessage ?? $"{context.DisplayName} cannot be in the future.",
                [context.MemberName!]);

        return ValidationResult.Success;
    }
}

// usage
public record CreateClaimRequest(
    [Range(1, int.MaxValue)] int PolicyId,
    [Range(1, int.MaxValue)] int HospitalId,
    [NotInFuture] DateOnly ClaimDate,
    [Range(typeof(decimal), "0.01", "10000000")] decimal Amount);
```

### IValidatableObject (cross-property rules)

When a rule involves several properties of the same object, implement `IValidatableObject`. `Validate` runs **only after all property attributes pass**.

```csharp
public record ClaimSearchRequest(DateOnly? From, DateOnly? To, decimal? MinAmount, decimal? MaxAmount)
    : IValidatableObject
{
    public IEnumerable<ValidationResult> Validate(ValidationContext context)
    {
        if (From is not null && To is not null && From > To)
            yield return new ValidationResult("From must be on or before To.", [nameof(From), nameof(To)]);

        if (MinAmount > MaxAmount)
            yield return new ValidationResult("MinAmount cannot exceed MaxAmount.", [nameof(MinAmount)]);
    }
}
```

Limitations of annotations: no dependency injection, no async, and rules are scattered over attributes. That is why many teams move to FluentValidation (section 6) once rules need the database.

## 4. Automatic 400 with [ApiController]

On a controller marked `[ApiController]`, model binding runs validation and, if `ModelState` is invalid, the framework **short-circuits** with a `400 Bad Request` before your action runs. You do not write `if (!ModelState.IsValid)`.

```csharp
[ApiController]
[Route("api/claims")]
public class ClaimsController(IClaimService service) : ControllerBase
{
    [HttpPost]
    public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest request, CancellationToken ct)
    {
        // Only reached when the request is valid
        var created = await service.CreateAsync(request, ct);
        return CreatedAtAction(nameof(GetById), new { id = created.ClaimId }, created);
    }
}
```

**Request and response**

```http
POST /api/claims
Content-Type: application/json

{ "policyId": 1, "hospitalId": 0, "claimDate": "2025-10-01", "amount": -500 }

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "HospitalId": [ "The field HospitalId must be between 1 and 2147483647." ],
    "Amount": [ "Amount must be between 0.01 and 10,000,000." ]
  },
  "traceId": "00-6f1d2c0a9b8e4f3a1c2d3e4f5a6b7c8d-1a2b3c4d5e6f7a8b-00"
}
```

This is a **`ValidationProblemDetails`**: a ProblemDetails (see the Error Handling page) plus an `errors` dictionary of field name to messages. Malformed JSON (for example `"amount": "abc"`) also produces a 400 with an error keyed by the JSON path, such as `"$.amount"`.

**Customising the automatic response**

```csharp
builder.Services.AddControllers()
    .ConfigureApiBehaviorOptions(options =>
    {
        // Option 1: turn it off and check ModelState yourself (rarely needed)
        // options.SuppressModelStateInvalidFilter = true;

        // Option 2: change the response shape or status
        options.InvalidModelStateResponseFactory = context =>
        {
            var problem = new ValidationProblemDetails(context.ModelState)
            {
                Status = StatusCodes.Status400BadRequest,
                Title = "Request validation failed",
                Instance = context.HttpContext.Request.Path
            };
            problem.Extensions["traceId"] = context.HttpContext.TraceIdentifier;
            return new BadRequestObjectResult(problem);
        };
    });
```

**Adding your own errors from an action** (for example after a service check):

```csharp
ModelState.AddModelError(nameof(request.ClaimDate), "Claim date is outside the policy period.");
return ValidationProblem(ModelState);   // 400 ValidationProblemDetails
```

## 5. Built-in Minimal API Validation (.NET 10)

Before .NET 10, minimal APIs ignored data annotations: you had to call `Validator.TryValidateObject` yourself or use a library. **.NET 10** adds built-in validation for minimal APIs.

```csharp
// Program.cs
builder.Services.AddValidation();

// Endpoints/ClaimEndpoints.cs
public static class ClaimEndpoints
{
    public static RouteGroupBuilder MapClaimEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/claims");

        group.MapPost("/", async (CreateClaimRequest request, IClaimService service, CancellationToken ct) =>
        {
            var created = await service.CreateAsync(request, ct);
            return TypedResults.Created($"/api/claims/{created.ClaimId}", created);
        });

        group.MapGet("/{id:int}", async ([Range(1, int.MaxValue)] int id, IClaimService service, CancellationToken ct) =>
            await service.GetByIdAsync(id, ct) is { } dto ? Results.Ok(dto) : Results.NotFound());

        return group;
    }
}
```

What it does:

- A source generator finds the parameter types of your endpoints (body DTOs, `[AsParameters]` types, and annotated route/query parameters) and generates validation code for them, so it is trim/AOT friendly.
- Data annotations, custom `ValidationAttribute`s and `IValidatableObject` are honoured, including nested objects and collections.
- An invalid request gets a **400 with a `ValidationProblemDetails` body**, the same shape as controllers, written via `IProblemDetailsService` if you registered `AddProblemDetails()`.
- Opt a single endpoint out with `.DisableValidation()`.
- For types that are not endpoint parameters but should still be validatable, mark them with `[ValidatableType]` (check the exact attribute/namespace in the docs for your SDK version; early .NET 10 previews also required an `InterceptorsNamespaces` MSBuild property, which the final release should not need).

## 6. FluentValidation

[FluentValidation](https://docs.fluentvalidation.net) is a popular library that expresses rules in code, supports DI and async rules, and keeps DTOs clean.

```bash
dotnet add package FluentValidation
dotnet add package FluentValidation.DependencyInjectionExtensions
```

**Note:** the old `FluentValidation.AspNetCore` package (automatic MVC integration) is no longer recommended by the FluentValidation authors, because the MVC pipeline is synchronous and cannot run async rules properly. Run validators **manually** or through a **filter** instead.

### A validator for CreateClaimRequest

```csharp
namespace ClaimsApi.Validators;

using ClaimsApi.Data;
using ClaimsApi.Dtos;
using FluentValidation;
using Microsoft.EntityFrameworkCore;

public sealed class CreateClaimRequestValidator : AbstractValidator<CreateClaimRequest>
{
    public CreateClaimRequestValidator(ClaimsDbContext db)
    {
        RuleFor(x => x.Amount)
            .GreaterThan(0).WithMessage("Amount must be greater than 0.")
            .LessThanOrEqualTo(10_000_000);

        RuleFor(x => x.HospitalId)
            .GreaterThan(0)
            .MustAsync((id, ct) => db.Hospitals.AnyAsync(h => h.HospitalId == id, ct))
            .WithMessage("Hospital {PropertyValue} does not exist.");

        RuleFor(x => x.PolicyId)
            .GreaterThan(0)
            .DependentRules(() =>
            {
                // Only run the DB check when PolicyId itself is valid
                RuleFor(x => x)
                    .MustAsync(async (request, ct) =>
                    {
                        var policy = await db.Policies
                            .AsNoTracking()
                            .Where(p => p.PolicyId == request.PolicyId)
                            .Select(p => new { p.StartDate, p.EndDate })
                            .SingleOrDefaultAsync(ct);

                        return policy is not null
                            && request.ClaimDate >= policy.StartDate
                            && request.ClaimDate <= policy.EndDate;
                    })
                    .WithName("ClaimDate")
                    .WithMessage("ClaimDate must fall within the policy's StartDate and EndDate.");
            });

        RuleFor(x => x.ClaimDate)
            .LessThanOrEqualTo(_ => DateOnly.FromDateTime(DateTime.UtcNow))
            .WithMessage("ClaimDate cannot be in the future.");
    }
}

public sealed class ApproveClaimRequestValidator : AbstractValidator<ApproveClaimRequest>
{
    public ApproveClaimRequestValidator() =>
        RuleFor(x => x.ApprovedAmount).GreaterThan(0);
}
```

Useful API pieces: `RuleFor`, `NotEmpty`, `NotNull`, `GreaterThan`, `InclusiveBetween`, `Length`, `Matches`, `Must`/`MustAsync`, `When`/`Unless`, `DependentRules`, `RuleForEach` (collections), `SetValidator` (nested), `WithMessage`, `WithErrorCode`, `CascadeMode.Stop`.

### Registering

```csharp
// Program.cs: registers every AbstractValidator<T> in the assembly
builder.Services.AddValidatorsFromAssemblyContaining<CreateClaimRequestValidator>();
```

Validators are registered as **scoped** by default, which matches `ClaimsDbContext` (also scoped). Do not register a validator that takes a DbContext as a singleton.

### Running a validator manually (controllers)

```csharp
[HttpPost]
public async Task<ActionResult<ClaimDto>> Create(
    CreateClaimRequest request,
    IValidator<CreateClaimRequest> validator,
    CancellationToken ct)
{
    var result = await validator.ValidateAsync(request, ct);
    if (!result.IsValid)
        return ValidationProblem(new ValidationProblemDetails(result.ToDictionary()));

    var created = await service.CreateAsync(request, ct);
    return CreatedAtAction(nameof(GetById), new { id = created.ClaimId }, created);
}
```

`result.ToDictionary()` returns `IDictionary<string, string[]>` grouped by property, exactly what `ValidationProblemDetails` and `Results.ValidationProblem` expect. Always call **`ValidateAsync`** when any rule is async; `Validate` throws if it meets an async rule.

### Running it via an endpoint filter (minimal APIs)

A reusable filter validates the first argument of type `T`:

```csharp
namespace ClaimsApi.Validators;

using FluentValidation;

public sealed class ValidationFilter<T>(IValidator<T> validator) : IEndpointFilter where T : class
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var argument = context.Arguments.OfType<T>().FirstOrDefault();
        if (argument is null)
            return TypedResults.BadRequest("Request body is required.");

        var result = await validator.ValidateAsync(argument, context.HttpContext.RequestAborted);
        if (!result.IsValid)
            return TypedResults.ValidationProblem(result.ToDictionary());

        return await next(context);
    }
}

// usage
group.MapPost("/", CreateClaim)
     .AddEndpointFilter<ValidationFilter<CreateClaimRequest>>();
```

For controllers, the equivalent is an async action filter (`IAsyncActionFilter`) that looks up `IValidator<T>` for each action argument; see the Filters page.

**Response for a claim date outside the policy**

```http
POST /api/claims
Content-Type: application/json

{ "policyId": 3, "hospitalId": 3, "claimDate": "2025-02-01", "amount": 20000 }

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "ClaimDate": [ "ClaimDate must fall within the policy's StartDate and EndDate." ]
  }
}
```

(Policy 3, `POL-1003`, ran from 2024-01-01 to 2024-12-31.)

## 7. Business Rules in the Service vs Input Validation

Some rules depend on the **current state** of data and can only be checked at the moment of the operation. Example: "only a `Pending` claim can be approved, and `ApprovedAmount` must be ≤ `Amount`". The validator for `ApproveClaimRequest` cannot know the claim's amount or status; the service can.

```csharp
public async Task<ClaimDto> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct)
        ?? throw new NotFoundException($"Claim {id} was not found.");

    if (claim.Status != ClaimStatus.Pending)
        throw new BusinessRuleException($"Only a Pending claim can be approved. Claim {id} is {claim.Status}.");

    if (request.ApprovedAmount > claim.Amount)
        throw new BusinessRuleException(
            $"ApprovedAmount ({request.ApprovedAmount}) cannot exceed the claimed Amount ({claim.Amount}).");

    claim.ApprovedAmount = request.ApprovedAmount;
    claim.Status = ClaimStatus.Approved;
    await db.SaveChangesAsync(ct);
    return claim.ToDto();
}
```

The exceptions are turned into ProblemDetails responses by a global handler (see the Error Handling page), or you can return a `Result<T>` instead of throwing.

| Check | Put it in | Why |
| --- | --- | --- |
| Required fields, ranges, formats, lengths | DTO attributes / validator | Cheap, no I/O, fails fast |
| Cross-field on same request (From ≤ To) | `IValidatableObject` / validator | Still only needs the request |
| Referenced row exists (hospital, policy) | Async validator or service | Needs the DB; either is fine |
| State transitions (Pending → Approved) | Service / domain entity | Must be checked inside the operation, ideally in the same transaction |
| Uniqueness (PolicyNo) | Service + unique index | Race conditions: only the DB index is truly safe |

Avoid duplicating every business rule in validators: a validator check passes, then another request changes the data before `SaveChanges` (check-then-act race). The service and database constraints are the source of truth.

## 8. 400 vs 422 (and 409)

| Status | Meaning | Use in ClaimsApi |
| --- | --- | --- |
| `400 Bad Request` | The request is malformed or fails input validation | Missing/invalid fields, bad JSON, negative amount. This is what `[ApiController]` and .NET 10 minimal validation return |
| `422 Unprocessable Content` (RFC 9110 name; often "Unprocessable Entity") | Syntax is fine, but the server cannot process it because of semantic/business rules | Claim date outside the policy period, approved amount above claimed amount |
| `409 Conflict` | Conflicts with the current state of the resource | Approving a claim that is already `Settled`; concurrency token mismatch |
| `404 Not Found` | The target resource does not exist | `POST /api/claims/9999/approve` |

Both 400-for-everything and 400/422 split are common. Pick one convention, document it in OpenAPI, and apply it consistently. A 422 is easy to return:

```csharp
return Problem(
    statusCode: StatusCodes.Status422UnprocessableEntity,
    title: "Business rule violated",
    detail: "ApprovedAmount (130000) cannot exceed the claimed Amount (120000).");
```

```http
POST /api/claims/1002/approve
Content-Type: application/json

{ "approvedAmount": 130000 }

HTTP/1.1 422 Unprocessable Entity
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.21",
  "title": "Business rule violated",
  "status": 422,
  "detail": "ApprovedAmount (130000) cannot exceed the claimed Amount (120000).",
  "traceId": "00-3c9a...-01"
}
```

## 9. Comparison Table

| Approach | Async / DB rules | DI | Works with | Response | Best for |
| --- | --- | --- | --- | --- | --- |
| Data annotations + `[ApiController]` | No | No | Controllers | Automatic 400 | Simple shape rules |
| Custom `ValidationAttribute` | No (sync only; `context.GetService` is possible but awkward) | Limited | Controllers, .NET 10 minimal APIs | Automatic 400 | Reusable single-property rules |
| `IValidatableObject` | No | No | Controllers, .NET 10 minimal APIs | Automatic 400 | Cross-property rules on one DTO |
| Minimal API `AddValidation()` (.NET 10) | No | No | Minimal APIs | Automatic 400 | Annotations in minimal APIs without a library |
| FluentValidation | Yes (`MustAsync`) | Yes | Both (manual or filter) | You build it (`ValidationProblem`) | Complex, testable, DB-aware rules |
| Service-layer checks | Yes | Yes | Both | Exception → handler, or `Result<T>` | Business rules and state transitions |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Separate input validation (400) from business rules (422/409); the service is the source of truth for business rules.
- `[ApiController]` validates automatically and returns a `ValidationProblemDetails` 400 before the action runs.
- `[Required]` on non-nullable value types never fails; use nullable types or a range.
- `IValidatableObject.Validate` runs only if all property attributes pass.
- .NET 10 adds `builder.Services.AddValidation()` for minimal APIs; disable per endpoint with `.DisableValidation()`.
- FluentValidation: register with `AddValidatorsFromAssemblyContaining<T>()`, call `ValidateAsync`, and avoid the deprecated auto-validation package.
- Validators that use `ClaimsDbContext` must be scoped (the default).
- Database constraints still matter: they close race conditions that validators cannot.
- Return field-keyed errors (`errors: { "Amount": [...] }`) so clients can show them next to inputs.

**Cheat sheet**

```csharp
// Annotations
public record CreateClaimRequest(
    [Range(1, int.MaxValue)] int PolicyId,
    [Range(1, int.MaxValue)] int HospitalId,
    [NotInFuture] DateOnly ClaimDate,
    [Range(typeof(decimal), "0.01", "10000000")] decimal Amount);

// Controllers: automatic 400 via [ApiController]; manual errors
ModelState.AddModelError("ClaimDate", "Outside policy period");
return ValidationProblem(ModelState);

// Minimal APIs (.NET 10)
builder.Services.AddValidation();
group.MapPost("/raw", Handler).DisableValidation();

// FluentValidation
builder.Services.AddValidatorsFromAssemblyContaining<CreateClaimRequestValidator>();
RuleFor(x => x.Amount).GreaterThan(0);
RuleFor(x => x.HospitalId).MustAsync((id, ct) => db.Hospitals.AnyAsync(h => h.HospitalId == id, ct));
var result = await validator.ValidateAsync(request, ct);
if (!result.IsValid) return TypedResults.ValidationProblem(result.ToDictionary());
group.MapPost("/", Create).AddEndpointFilter<ValidationFilter<CreateClaimRequest>>();

// Business rule -> 422
return Problem(statusCode: 422, title: "Business rule violated", detail: "...");
```

**Checklist**

- [ ] Annotate `CreateClaimRequest` with `[Range]` and a custom `[NotInFuture]` attribute
- [ ] Show the automatic 400 `ValidationProblemDetails` response from `[ApiController]`
- [ ] Explain why `[Required]` on `decimal` does nothing and fix it
- [ ] Implement `IValidatableObject` for a From/To date range
- [ ] Enable `AddValidation()` on a .NET 10 minimal API and test a bad request
- [ ] Write a FluentValidation validator with an async rule that checks the policy dates via `ClaimsDbContext`
- [ ] Run the validator from a controller and from an endpoint filter
- [ ] Move "only Pending can be approved" into `ClaimService` and return 422/409
- [ ] Decide and document the team convention for 400 vs 422

**Interview questions (short answers)**

1. **What does `[ApiController]` do for validation?** It runs model validation after binding and automatically returns a 400 `ValidationProblemDetails` if `ModelState` is invalid, so actions don't check `ModelState.IsValid`.
2. **What is `ValidationProblemDetails`?** A ProblemDetails (RFC 9457) response with an extra `errors` dictionary mapping field names to error messages.
3. **Why might `[Required]` not work on an `int` property?** Value types always have a value (0), so the attribute never fails; use `int?` with `[Required]` or a `[Range]` that excludes 0.
4. **When does `IValidatableObject.Validate` run?** After all property-level attributes pass; it is for cross-property rules.
5. **How do you write a reusable custom rule?** Derive from `ValidationAttribute` and override `IsValid(object?, ValidationContext)`.
6. **Do minimal APIs validate data annotations?** From .NET 10, yes, after calling `builder.Services.AddValidation()`; before that you needed manual code or a library.
7. **Why use FluentValidation?** Rules in code, DI support, async rules (e.g. DB lookups), easy unit testing, cleaner DTOs.
8. **Why is `FluentValidation.AspNetCore` auto-validation discouraged?** The MVC validation pipeline is synchronous, so async rules can't run properly; the authors recommend manual validation or filters.
9. **`Validate` vs `ValidateAsync`?** Use `ValidateAsync` whenever a validator has async rules; `Validate` throws on async rules.
10. **What lifetime should a validator using DbContext have?** Scoped (the default with `AddValidatorsFromAssembly...`), never singleton.
11. **Input validation vs business rules?** Input validation checks the request shape without state; business rules depend on current data (claim status) and belong in the service.
12. **400 vs 422?** 400 for malformed or invalid input; 422 when the request is well-formed but violates semantic/business rules.
13. **When would you return 409?** When the request conflicts with the resource's current state, such as approving an already-settled claim or a concurrency conflict.
14. **Why keep database constraints if you validate in code?** Validators can race with concurrent requests; unique indexes, FKs and CHECK constraints are the final guarantee.
15. **How do you return validation errors from an endpoint filter?** `TypedResults.ValidationProblem(result.ToDictionary())` short-circuits with a 400 ValidationProblemDetails.
