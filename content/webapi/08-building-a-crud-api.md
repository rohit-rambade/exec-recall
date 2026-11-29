# Building a CRUD API

A complete, step-by-step Create/Read/Update/Delete API for claims: entity, DTOs, a thread-safe in-memory `ClaimService` seeded with claims 1001–1007, a full `ClaimsController`, the same API as minimal endpoints, and a `.http` file that exercises every endpoint.

The store is in memory on purpose. It keeps the focus on HTTP semantics (routes, verbs, status codes, Location headers). The Entity Framework Core with SQL Server page swaps it for a real database without touching the controller.

## 1. What We Are Building

| Verb | Route | Action | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET` | `/api/claims` | List all claims | `200 OK` + array | - |
| `GET` | `/api/claims/{id:int}` | One claim | `200 OK` + object | `404 Not Found` |
| `POST` | `/api/claims` | Create a claim | `201 Created` + `Location` header + object | `400 Bad Request` |
| `PUT` | `/api/claims/{id:int}` | Replace editable fields | `204 No Content` | `400`, `404`, `409` |
| `POST` | `/api/claims/{id:int}/approve` | Approve a pending claim | `200 OK` + object | `400`, `404`, `409` |
| `POST` | `/api/claims/{id:int}/reject` | Reject a pending claim | `200 OK` + object | `404`, `409` |
| `PATCH` | `/api/claims/{id:int}` | Partial update (JSON Patch) | `200 OK` / `204` | `400`, `404` |
| `DELETE` | `/api/claims/{id:int}` | Delete a claim | `204 No Content` | `404`, `409` |

Project layout after this page:

```text
ClaimsApi/
├─ Controllers/ClaimsController.cs
├─ Endpoints/ClaimEndpoints.cs        (minimal API version)
├─ Models/Claim.cs, Policy.cs, Patient.cs, Hospital.cs, ClaimStatus.cs
├─ Dtos/ClaimDtos.cs
├─ Services/IClaimService.cs, ClaimService.cs
├─ ClaimsApi.http
└─ Program.cs
```

## 2. Step 1: The Entities

Entities model the domain and (later) the database tables. They are **never** returned directly from the API.

```csharp
// Models/ClaimStatus.cs
namespace ClaimsApi.Models;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }
```

```csharp
// Models/Claim.cs
namespace ClaimsApi.Models;

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public Policy? Policy { get; set; }
    public int HospitalId { get; set; }
    public Hospital? Hospital { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public decimal? ApprovedAmount { get; set; }
    public ClaimStatus Status { get; set; }
}
```

`Patient`, `Policy` and `Hospital` follow the same shape (see the Sample Database page for their columns). `Policy` has `PolicyNo`, `StartDate`, `EndDate` and a `Patient` navigation; `Hospital` has `Name` and `City`.

## 3. Step 2: The DTOs

DTOs are the API's contract. Response DTOs flatten related data; request DTOs contain only what the client is allowed to send.

```csharp
// Dtos/ClaimDtos.cs
namespace ClaimsApi.Dtos;

public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                       DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);

public record CreateClaimRequest(int PolicyId, int HospitalId, DateOnly ClaimDate, decimal Amount);
public record UpdateClaimRequest(int HospitalId, DateOnly ClaimDate, decimal Amount);
public record ApproveClaimRequest(decimal ApprovedAmount);
```

Notice what is missing from the request DTOs: `ClaimId` (server generates it), `Status` and `ApprovedAmount` (only changed through approve/reject). That is how you prevent over-posting. See the DTOs & Mapping page for more.

## 4. Step 3: The Service Interface and Result Type

The service owns the business rules. The controller only translates HTTP to service calls and results to status codes.

A small result type lets the service say *why* something failed without throwing exceptions for normal outcomes:

```csharp
// Services/ServiceResult.cs
namespace ClaimsApi.Services;

public enum ServiceError { None, NotFound, Invalid, Conflict }

public record ServiceResult<T>(T? Value, ServiceError Error = ServiceError.None, string? Message = null)
{
    public bool Ok => Error == ServiceError.None;
    public static ServiceResult<T> Success(T value) => new(value);
    public static ServiceResult<T> NotFound() => new(default, ServiceError.NotFound);
    public static ServiceResult<T> Invalid(string msg) => new(default, ServiceError.Invalid, msg);
    public static ServiceResult<T> Conflict(string msg) => new(default, ServiceError.Conflict, msg);
}
```

```csharp
// Services/IClaimService.cs
using ClaimsApi.Dtos;

namespace ClaimsApi.Services;

public interface IClaimService
{
    Task<IReadOnlyList<ClaimDto>> GetAllAsync(CancellationToken ct = default);
    Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default);
    Task<ServiceResult<ClaimDto>> CreateAsync(CreateClaimRequest request, CancellationToken ct = default);
    Task<ServiceResult<ClaimDto>> UpdateAsync(int id, UpdateClaimRequest request, CancellationToken ct = default);
    Task<ServiceResult<ClaimDto>> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct = default);
    Task<ServiceResult<ClaimDto>> RejectAsync(int id, CancellationToken ct = default);
    Task<ServiceResult<bool>> DeleteAsync(int id, CancellationToken ct = default);
}
```

Methods are `async` even though the in-memory version is synchronous. When EF Core replaces it, the interface does not change.

## 5. Step 4: The In-Memory ClaimService

Requirements:

- Seeded with the SQL sample data (claims 1001–1007, policies, patients, hospitals).
- **Thread-safe**: ASP.NET Core serves requests in parallel, and the service is registered as a **singleton** (one shared list). `List<T>` is not thread-safe, so every read and write takes a lock.
- New ids continue from 1008.

```csharp
// Services/ClaimService.cs
using ClaimsApi.Dtos;
using ClaimsApi.Models;

namespace ClaimsApi.Services;

public sealed class ClaimService : IClaimService
{
    private readonly Lock _lock = new();          // System.Threading.Lock (.NET 9+); use `object` on older versions
    private int _nextId = 1008;

    private readonly List<Patient> _patients =
    [
        new() { PatientId = 101, Name = "Ravi Kumar",  Gender = 'M', DOB = new(1985, 3, 12),  City = "Pune" },
        new() { PatientId = 102, Name = "Sunita Shah", Gender = 'F', DOB = new(1990, 7, 25),  City = "Mumbai" },
        new() { PatientId = 103, Name = "Arjun Mehta", Gender = 'M', DOB = new(1978, 11, 2),  City = "Delhi" },
        new() { PatientId = 104, Name = "Kavya Nair",  Gender = 'F', DOB = new(2001, 1, 18),  City = "Pune" },
    ];

    private readonly List<Policy> _policies =
    [
        new() { PolicyId = 1, PatientId = 101, PolicyNo = "POL-1001", SumInsured = 500000,  StartDate = new(2025, 4, 1),  EndDate = new(2026, 3, 31) },
        new() { PolicyId = 2, PatientId = 102, PolicyNo = "POL-1002", SumInsured = 300000,  StartDate = new(2025, 6, 1),  EndDate = new(2026, 5, 31) },
        new() { PolicyId = 3, PatientId = 103, PolicyNo = "POL-1003", SumInsured = 1000000, StartDate = new(2024, 1, 1),  EndDate = new(2024, 12, 31) },
        new() { PolicyId = 4, PatientId = 104, PolicyNo = "POL-1004", SumInsured = 200000,  StartDate = new(2025, 10, 1), EndDate = new(2026, 9, 30) },
    ];

    private readonly List<Hospital> _hospitals =
    [
        new() { HospitalId = 1, Name = "City Care",   City = "Pune" },
        new() { HospitalId = 2, Name = "Lifeline",    City = "Mumbai" },
        new() { HospitalId = 3, Name = "Apollo Plus", City = "Delhi" },
        new() { HospitalId = 4, Name = "Sunrise",     City = "Pune" },
    ];

    private readonly List<Claim> _claims =
    [
        new() { ClaimId = 1001, PolicyId = 1, HospitalId = 1, ClaimDate = new(2025, 5, 10),  Amount = 45000,  ApprovedAmount = 40000,  Status = ClaimStatus.Settled },
        new() { ClaimId = 1002, PolicyId = 1, HospitalId = 2, ClaimDate = new(2025, 9, 2),   Amount = 120000, ApprovedAmount = null,   Status = ClaimStatus.Pending },
        new() { ClaimId = 1003, PolicyId = 2, HospitalId = 2, ClaimDate = new(2025, 7, 15),  Amount = 30000,  ApprovedAmount = 30000,  Status = ClaimStatus.Approved },
        new() { ClaimId = 1004, PolicyId = 2, HospitalId = 1, ClaimDate = new(2025, 12, 1),  Amount = 85000,  ApprovedAmount = 0,      Status = ClaimStatus.Rejected },
        new() { ClaimId = 1005, PolicyId = 3, HospitalId = 3, ClaimDate = new(2024, 3, 20),  Amount = 250000, ApprovedAmount = 230000, Status = ClaimStatus.Settled },
        new() { ClaimId = 1006, PolicyId = 3, HospitalId = 3, ClaimDate = new(2024, 8, 11),  Amount = 60000,  ApprovedAmount = 60000,  Status = ClaimStatus.Settled },
        new() { ClaimId = 1007, PolicyId = 4, HospitalId = 1, ClaimDate = new(2025, 11, 5),  Amount = 15000,  ApprovedAmount = null,   Status = ClaimStatus.Pending },
    ];

    // ---------- Reads ----------

    public Task<IReadOnlyList<ClaimDto>> GetAllAsync(CancellationToken ct = default)
    {
        lock (_lock)
        {
            IReadOnlyList<ClaimDto> list = _claims.OrderBy(c => c.ClaimId).Select(ToDto).ToList();
            return Task.FromResult(list);
        }
    }

    public Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var claim = _claims.FirstOrDefault(c => c.ClaimId == id);
            return Task.FromResult(claim is null ? null : ToDto(claim));
        }
    }

    // ---------- Writes ----------

    public Task<ServiceResult<ClaimDto>> CreateAsync(CreateClaimRequest req, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var policy = _policies.FirstOrDefault(p => p.PolicyId == req.PolicyId);
            if (policy is null) return Task.FromResult(ServiceResult<ClaimDto>.Invalid($"Policy {req.PolicyId} does not exist."));

            var error = Validate(policy, req.HospitalId, req.ClaimDate, req.Amount);
            if (error is not null) return Task.FromResult(ServiceResult<ClaimDto>.Invalid(error));

            var claim = new Claim
            {
                ClaimId = _nextId++,
                PolicyId = req.PolicyId,
                HospitalId = req.HospitalId,
                ClaimDate = req.ClaimDate,
                Amount = req.Amount,
                Status = ClaimStatus.Pending          // server decides, not the client
            };
            _claims.Add(claim);
            return Task.FromResult(ServiceResult<ClaimDto>.Success(ToDto(claim)));
        }
    }

    public Task<ServiceResult<ClaimDto>> UpdateAsync(int id, UpdateClaimRequest req, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var claim = _claims.FirstOrDefault(c => c.ClaimId == id);
            if (claim is null) return Task.FromResult(ServiceResult<ClaimDto>.NotFound());
            if (claim.Status != ClaimStatus.Pending)
                return Task.FromResult(ServiceResult<ClaimDto>.Conflict("Only a pending claim can be edited."));

            var policy = _policies.First(p => p.PolicyId == claim.PolicyId);
            var error = Validate(policy, req.HospitalId, req.ClaimDate, req.Amount);
            if (error is not null) return Task.FromResult(ServiceResult<ClaimDto>.Invalid(error));

            claim.HospitalId = req.HospitalId;
            claim.ClaimDate = req.ClaimDate;
            claim.Amount = req.Amount;
            return Task.FromResult(ServiceResult<ClaimDto>.Success(ToDto(claim)));
        }
    }

    public Task<ServiceResult<ClaimDto>> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var claim = _claims.FirstOrDefault(c => c.ClaimId == id);
            if (claim is null) return Task.FromResult(ServiceResult<ClaimDto>.NotFound());
            if (claim.Status != ClaimStatus.Pending)
                return Task.FromResult(ServiceResult<ClaimDto>.Conflict($"Claim {id} is {claim.Status}; only Pending claims can be approved."));
            if (req.ApprovedAmount <= 0 || req.ApprovedAmount > claim.Amount)
                return Task.FromResult(ServiceResult<ClaimDto>.Invalid("ApprovedAmount must be > 0 and <= Amount."));

            claim.ApprovedAmount = req.ApprovedAmount;
            claim.Status = ClaimStatus.Approved;
            return Task.FromResult(ServiceResult<ClaimDto>.Success(ToDto(claim)));
        }
    }

    public Task<ServiceResult<ClaimDto>> RejectAsync(int id, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var claim = _claims.FirstOrDefault(c => c.ClaimId == id);
            if (claim is null) return Task.FromResult(ServiceResult<ClaimDto>.NotFound());
            if (claim.Status != ClaimStatus.Pending)
                return Task.FromResult(ServiceResult<ClaimDto>.Conflict($"Claim {id} is {claim.Status}; only Pending claims can be rejected."));

            claim.ApprovedAmount = 0;
            claim.Status = ClaimStatus.Rejected;
            return Task.FromResult(ServiceResult<ClaimDto>.Success(ToDto(claim)));
        }
    }

    public Task<ServiceResult<bool>> DeleteAsync(int id, CancellationToken ct = default)
    {
        lock (_lock)
        {
            var claim = _claims.FirstOrDefault(c => c.ClaimId == id);
            if (claim is null) return Task.FromResult(ServiceResult<bool>.NotFound());
            if (claim.Status == ClaimStatus.Settled)
                return Task.FromResult(ServiceResult<bool>.Conflict("A settled claim cannot be deleted."));

            _claims.Remove(claim);
            return Task.FromResult(ServiceResult<bool>.Success(true));
        }
    }

    // ---------- Helpers (called inside the lock) ----------

    private string? Validate(Policy policy, int hospitalId, DateOnly claimDate, decimal amount)
    {
        if (amount <= 0) return "Amount must be greater than 0.";
        if (!_hospitals.Any(h => h.HospitalId == hospitalId)) return $"Hospital {hospitalId} does not exist.";
        if (claimDate < policy.StartDate || claimDate > policy.EndDate)
            return $"ClaimDate must be between {policy.StartDate:yyyy-MM-dd} and {policy.EndDate:yyyy-MM-dd}.";
        return null;
    }

    private ClaimDto ToDto(Claim c)
    {
        var policy = _policies.First(p => p.PolicyId == c.PolicyId);
        var patient = _patients.First(p => p.PatientId == policy.PatientId);
        var hospital = _hospitals.First(h => h.HospitalId == c.HospitalId);
        return new ClaimDto(c.ClaimId, policy.PolicyNo, patient.Name, hospital.Name,
                            c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString());
    }
}
```

**Why map to DTOs inside the lock?** The DTO is an immutable snapshot. If you returned the `Claim` object itself, another request could change it while the first is still serialising it.

**Alternatives to `lock`:** `ConcurrentDictionary<int, Claim>` works for simple get/add/remove, but rules like "check status then change it" span several operations, so a lock is simpler and correct. For an in-memory demo, correctness beats cleverness.

## 6. Step 5: Register the Service

```csharp
// Program.cs
using ClaimsApi.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddOpenApi();                                  // .NET 9+
builder.Services.AddSingleton<IClaimService, ClaimService>();   // singleton: one shared in-memory list

var app = builder.Build();

if (app.Environment.IsDevelopment())
    app.MapOpenApi();                                           // /openapi/v1.json

app.UseHttpsRedirection();
app.MapControllers();
app.Run();
```

**Lifetime matters here.** With `AddScoped` or `AddTransient`, each request would get a fresh `ClaimService` with a fresh seeded list, so a `POST` would "disappear" on the next `GET`. The in-memory store must be a singleton. When EF Core arrives, the service becomes scoped because `DbContext` is scoped. See the Dependency Injection page.

## 7. Step 6: The Full ClaimsController

```csharp
// Controllers/ClaimsController.cs
using ClaimsApi.Dtos;
using ClaimsApi.Services;
using Microsoft.AspNetCore.Mvc;

namespace ClaimsApi.Controllers;

[ApiController]
[Route("api/claims")]
[Produces("application/json")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    // GET /api/claims
    [HttpGet]
    [ProducesResponseType<IReadOnlyList<ClaimDto>>(StatusCodes.Status200OK)]
    public async Task<ActionResult<IReadOnlyList<ClaimDto>>> GetAll(CancellationToken ct)
        => Ok(await claims.GetAllAsync(ct));

    // GET /api/claims/1001
    [HttpGet("{id:int}", Name = "GetClaimById")]
    [ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
    {
        var claim = await claims.GetByIdAsync(id, ct);
        return claim is null ? NotFound() : Ok(claim);
    }

    // POST /api/claims
    [HttpPost]
    [ProducesResponseType<ClaimDto>(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest request, CancellationToken ct)
    {
        var result = await claims.CreateAsync(request, ct);
        if (!result.Ok) return ToProblem(result.Error, result.Message);

        // 201 + Location: /api/claims/1008 + body
        return CreatedAtRoute("GetClaimById", new { id = result.Value!.ClaimId }, result.Value);
    }

    // PUT /api/claims/1002
    [HttpPut("{id:int}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Update(int id, UpdateClaimRequest request, CancellationToken ct)
    {
        var result = await claims.UpdateAsync(id, request, ct);
        return result.Ok ? NoContent() : ToProblem(result.Error, result.Message);
    }

    // POST /api/claims/1002/approve
    [HttpPost("{id:int}/approve")]
    [ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request, CancellationToken ct)
    {
        var result = await claims.ApproveAsync(id, request, ct);
        return result.Ok ? Ok(result.Value) : ToProblem(result.Error, result.Message);
    }

    // POST /api/claims/1007/reject
    [HttpPost("{id:int}/reject")]
    [ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<ClaimDto>> Reject(int id, CancellationToken ct)
    {
        var result = await claims.RejectAsync(id, ct);
        return result.Ok ? Ok(result.Value) : ToProblem(result.Error, result.Message);
    }

    // DELETE /api/claims/1007
    [HttpDelete("{id:int}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var result = await claims.DeleteAsync(id, ct);
        return result.Ok ? NoContent() : ToProblem(result.Error, result.Message);
    }

    private ObjectResult ToProblem(ServiceError error, string? detail) => error switch
    {
        ServiceError.NotFound => Problem(statusCode: 404, title: "Claim not found"),
        ServiceError.Conflict => Problem(statusCode: 409, title: "Conflict", detail: detail),
        _                     => Problem(statusCode: 400, title: "Invalid request", detail: detail)
    };
}
```

**Key points in the controller**

- `[ApiController]` gives automatic `400` for invalid model state, binding inference (`[FromBody]` for complex types) and ProblemDetails for error codes.
- `{id:int}` is a route constraint: `/api/claims/abc` does not match, so it returns `404` instead of reaching the action.
- `CreatedAtRoute` (or `CreatedAtAction(nameof(GetById), ...)`) builds the `Location` header from routing, so you never hard-code URLs.
- `CancellationToken` parameters are bound automatically to `HttpContext.RequestAborted`.
- `Problem(...)` returns an RFC 9457 ProblemDetails body (`application/problem+json`).

## 8. PATCH: Status Changes and JSON Patch

**Option A: task-based endpoints (used in ClaimsApi).** State transitions like approve/reject carry business meaning, rules and (later) different authorisation. Modelling them as explicit `POST /approve` and `POST /reject` actions is clearer than letting the client patch `status` directly. This is the recommended approach for workflows.

**Option B: JSON Patch (RFC 6902).** A generic partial update: the client sends a list of operations.

```http
PATCH /api/claims/1002
Content-Type: application/json-patch+json

[
  { "op": "replace", "path": "/amount", "value": 110000 },
  { "op": "replace", "path": "/hospitalId", "value": 1 }
]
```

Historically, ASP.NET Core JSON Patch support required `Microsoft.AspNetCore.JsonPatch` plus `Microsoft.AspNetCore.Mvc.NewtonsoftJson` (Newtonsoft.Json). In .NET 10 a System.Text.Json-based implementation (`Microsoft.AspNetCore.JsonPatch.SystemTextJson`) is available. Check the docs for your version.

```csharp
// Apply the patch to an UPDATE DTO, never to the entity.
[HttpPatch("{id:int}")]
public async Task<IActionResult> Patch(int id, JsonPatchDocument<UpdateClaimRequestPatch> patch, CancellationToken ct)
{
    // ClaimDto has no HospitalId, so the service exposes the current editable fields separately
    // (an extra IClaimService method, e.g. Task<UpdateClaimRequest?> GetEditableAsync(int id, CancellationToken ct)).
    var current = await claims.GetEditableAsync(id, ct);
    if (current is null) return NotFound();

    var model = new UpdateClaimRequestPatch { HospitalId = current.HospitalId, ClaimDate = current.ClaimDate, Amount = current.Amount };
    patch.ApplyTo(model, ModelState);                 // records invalid ops as model errors
    if (!ModelState.IsValid) return ValidationProblem(ModelState);

    var result = await claims.UpdateAsync(id, new(model.HospitalId, model.ClaimDate, model.Amount), ct);
    return result.Ok ? NoContent() : ToProblem(result.Error, result.Message);
}

public class UpdateClaimRequestPatch          // mutable class: JSON Patch needs settable properties
{
    public int HospitalId { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
}
```

**Simpler alternative: JSON Merge Patch style.** Accept a DTO with nullable properties and update only the non-null ones (`{ "amount": 110000 }`). Easy to implement, but you cannot distinguish "set to null" from "not sent".

| Approach | Pros | Cons |
| --- | --- | --- |
| Task endpoints (`/approve`) | Explicit intent, easy to authorise and validate | One endpoint per action |
| JSON Patch | Standard, precise, supports arrays | Verbose for clients; package/serializer setup |
| Nullable-field DTO | Very simple | Cannot set a field to null |

## 9. The Same API as Minimal Endpoints

The service is identical; only the HTTP layer changes. Grouping keeps it tidy.

```csharp
// Endpoints/ClaimEndpoints.cs
using ClaimsApi.Dtos;
using ClaimsApi.Services;
using Microsoft.AspNetCore.Http.HttpResults;

namespace ClaimsApi.Endpoints;

public static class ClaimEndpoints
{
    public static RouteGroupBuilder MapClaimEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/claims").WithTags("Claims");

        group.MapGet("/", async (IClaimService svc, CancellationToken ct) =>
            TypedResults.Ok(await svc.GetAllAsync(ct)));

        group.MapGet("/{id:int}", async Task<Results<Ok<ClaimDto>, NotFound>> (int id, IClaimService svc, CancellationToken ct) =>
            await svc.GetByIdAsync(id, ct) is { } claim ? TypedResults.Ok(claim) : TypedResults.NotFound())
            .WithName("GetClaim");

        group.MapPost("/", async Task<Results<Created<ClaimDto>, ProblemHttpResult>> (CreateClaimRequest req, IClaimService svc, CancellationToken ct) =>
        {
            var r = await svc.CreateAsync(req, ct);
            return r.Ok
                ? TypedResults.Created($"/api/claims/{r.Value!.ClaimId}", r.Value)
                : ToProblem(r);
        });

        group.MapPut("/{id:int}", async Task<Results<NoContent, ProblemHttpResult>> (int id, UpdateClaimRequest req, IClaimService svc, CancellationToken ct) =>
        {
            var r = await svc.UpdateAsync(id, req, ct);
            return r.Ok ? TypedResults.NoContent() : ToProblem(r);
        });

        group.MapPost("/{id:int}/approve", async Task<Results<Ok<ClaimDto>, ProblemHttpResult>> (int id, ApproveClaimRequest req, IClaimService svc, CancellationToken ct) =>
        {
            var r = await svc.ApproveAsync(id, req, ct);
            return r.Ok ? TypedResults.Ok(r.Value!) : ToProblem(r);
        });

        group.MapPost("/{id:int}/reject", async Task<Results<Ok<ClaimDto>, ProblemHttpResult>> (int id, IClaimService svc, CancellationToken ct) =>
        {
            var r = await svc.RejectAsync(id, ct);
            return r.Ok ? TypedResults.Ok(r.Value!) : ToProblem(r);
        });

        group.MapDelete("/{id:int}", async Task<Results<NoContent, ProblemHttpResult>> (int id, IClaimService svc, CancellationToken ct) =>
        {
            var r = await svc.DeleteAsync(id, ct);
            return r.Ok ? TypedResults.NoContent() : ToProblem(r);
        });

        return group;
    }

    private static ProblemHttpResult ToProblem<T>(ServiceResult<T> r) => r.Error switch
    {
        ServiceError.NotFound => TypedResults.Problem(statusCode: 404, title: "Claim not found"),
        ServiceError.Conflict => TypedResults.Problem(statusCode: 409, title: "Conflict", detail: r.Message),
        _                     => TypedResults.Problem(statusCode: 400, title: "Invalid request", detail: r.Message)
    };
}
```

```csharp
// Program.cs (minimal API style)
builder.Services.AddSingleton<IClaimService, ClaimService>();
// ...
app.MapClaimEndpoints();
```

`TypedResults` plus `Results<T1, T2>` give compile-time checking and let the OpenAPI document list every possible response without extra attributes. Do not map both the controller and the minimal group to the same routes in one app; you will get an `AmbiguousMatchException`.

## 10. Testing Every Endpoint with a .http File

Visual Studio, VS Code (REST Client extension) and Rider can run `.http` files. The webapi template creates `ClaimsApi.http`. Requests are separated by `###`. Port numbers come from `Properties/launchSettings.json`.

```http
@baseUrl = https://localhost:7001

### 1. Get all claims
GET {{baseUrl}}/api/claims
Accept: application/json

# Expected: 200 OK
# [ { "claimId": 1001, "policyNo": "POL-1001", "patientName": "Ravi Kumar", ... }, ... 7 items ]

### 2. Get one claim
GET {{baseUrl}}/api/claims/1001

# Expected: 200 OK
# {"claimId":1001,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care",
#  "claimDate":"2025-05-10","amount":45000,"approvedAmount":40000,"status":"Settled"}

### 3. Get a claim that does not exist
GET {{baseUrl}}/api/claims/9999

# Expected: 404 Not Found (application/problem+json)

### 4. Create a claim
POST {{baseUrl}}/api/claims
Content-Type: application/json

{
  "policyId": 1,
  "hospitalId": 2,
  "claimDate": "2025-10-20",
  "amount": 18000
}

# Expected: 201 Created
# Location: https://localhost:7001/api/claims/1008
# {"claimId":1008,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline",
#  "claimDate":"2025-10-20","amount":18000,"approvedAmount":null,"status":"Pending"}

### 5. Create with a date outside the policy period
POST {{baseUrl}}/api/claims
Content-Type: application/json

{ "policyId": 3, "hospitalId": 3, "claimDate": "2025-02-01", "amount": 5000 }

# Expected: 400 Bad Request
# { "title": "Invalid request", "status": 400, "detail": "ClaimDate must be between 2024-01-01 and 2024-12-31." }

### 6. Update a pending claim
PUT {{baseUrl}}/api/claims/1002
Content-Type: application/json

{ "hospitalId": 1, "claimDate": "2025-09-02", "amount": 110000 }

# Expected: 204 No Content

### 7. Update a settled claim
PUT {{baseUrl}}/api/claims/1001
Content-Type: application/json

{ "hospitalId": 1, "claimDate": "2025-05-10", "amount": 50000 }

# Expected: 409 Conflict ("Only a pending claim can be edited.")

### 8. Approve a pending claim
POST {{baseUrl}}/api/claims/1002/approve
Content-Type: application/json

{ "approvedAmount": 100000 }

# Expected: 200 OK  ... "approvedAmount":100000,"status":"Approved"

### 9. Approve it again
POST {{baseUrl}}/api/claims/1002/approve
Content-Type: application/json

{ "approvedAmount": 100000 }

# Expected: 409 Conflict ("Claim 1002 is Approved; only Pending claims can be approved.")

### 10. Reject a pending claim
POST {{baseUrl}}/api/claims/1007/reject

# Expected: 200 OK  ... "approvedAmount":0,"status":"Rejected"

### 11. Delete a claim
DELETE {{baseUrl}}/api/claims/1008

# Expected: 204 No Content

### 12. Delete it again
DELETE {{baseUrl}}/api/claims/1008

# Expected: 404 Not Found

### 13. Invalid JSON body
POST {{baseUrl}}/api/claims
Content-Type: application/json

{ "policyId": "abc" }

# Expected: 400 Bad Request (automatic, from [ApiController]) with "errors" dictionary
```

The `curl` equivalent of request 4:

```bash
curl -i -X POST https://localhost:7001/api/claims \
  -H "Content-Type: application/json" \
  -d '{"policyId":1,"hospitalId":2,"claimDate":"2025-10-20","amount":18000}'
```

## 11. Status Code Decisions

| Situation | Code | Notes |
| --- | --- | --- |
| Read succeeded | `200 OK` | Empty list is still `200` with `[]`, not `404` |
| Created | `201 Created` | `Location` header + body |
| Updated/deleted, nothing to return | `204 No Content` | No body |
| Updated and returning the new state | `200 OK` | Fine too; be consistent |
| Malformed body or failed validation | `400 Bad Request` | ProblemDetails / ValidationProblemDetails |
| Id not found | `404 Not Found` | |
| Valid request but wrong state (approve an approved claim) | `409 Conflict` | Some teams use `422 Unprocessable Entity` for business-rule failures |
| Unsupported content type | `415` | Automatic |

## 12. Common Mistakes

**1. Returning entities.**

```csharp
// BAD: exposes internal shape, navigation cycles (Claim -> Policy -> Claims -> ...),
// and binding Claim on POST lets the client set Status = "Approved".
[HttpPost] public IActionResult Create(Claim claim) { ... }
```

Use `CreateClaimRequest` in, `ClaimDto` out.

**2. Wrong status codes.**

```csharp
return Ok(created);              // BAD: should be 201 + Location
return Ok();                     // BAD for DELETE; use NoContent()
return BadRequest();             // BAD when the claim simply does not exist; use NotFound()
return StatusCode(500, "...");   // BAD for business-rule failures; use 400/409
```

**3. No 404.** Returning `Ok(null)` produces `204 No Content` (the default output formatters turn a null result into 204), which hides the error from the client. Always check and return `NotFound()`.

**4. Forgetting the route constraint.** Without `{id:int}`, `GET /api/claims/abc` reaches the action and model binding fails with a `400`. With it, the route does not match and the result is `404`.

**5. Wrong service lifetime for the in-memory store.** Scoped/transient means data resets every request.

**6. Unsafe shared state.** A singleton with a plain `List<T>` and no lock will eventually corrupt under concurrent requests.

**7. Using PUT for actions.** `PUT /api/claims/1002` with `{ "status": "Approved" }` bypasses the approve rules. Use the `/approve` endpoint.

**8. Business logic in the controller.** Validation of policy dates and status transitions belongs in the service, so minimal endpoints, background jobs and tests share it.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Controllers translate HTTP to service calls; services own business rules; DTOs define the contract.
- `POST` returns `201 Created` with a `Location` header (`CreatedAtRoute`/`CreatedAtAction`/`TypedResults.Created`).
- `PUT` and `DELETE` usually return `204 No Content`; a missing id returns `404`.
- Model workflow transitions (approve, reject) as task endpoints, not as a generic status update.
- JSON Patch is the standard for partial updates; apply it to a DTO, never to an entity.
- An in-memory store must be a singleton and thread-safe.
- Keep service methods async from day one so swapping to EF Core does not change the interface.
- `TypedResults` + `Results<...>` gives typed minimal endpoints with accurate OpenAPI metadata.
- Use `{id:int}` route constraints and pass `CancellationToken` through.

**Cheat sheet**

```csharp
builder.Services.AddSingleton<IClaimService, ClaimService>();   // in-memory store

[ApiController, Route("api/claims")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet] public async Task<ActionResult<IReadOnlyList<ClaimDto>>> GetAll(CancellationToken ct) => Ok(await claims.GetAllAsync(ct));
    [HttpGet("{id:int}", Name = "GetClaimById")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
        => await claims.GetByIdAsync(id, ct) is { } c ? Ok(c) : NotFound();
    [HttpPost] public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest r, CancellationToken ct)
    { var res = await claims.CreateAsync(r, ct); return CreatedAtRoute("GetClaimById", new { id = res.Value!.ClaimId }, res.Value); }
    [HttpPut("{id:int}")]    public async Task<IActionResult> Update(int id, UpdateClaimRequest r, CancellationToken ct) { /* ... */ return NoContent(); }
    [HttpDelete("{id:int}")] public async Task<IActionResult> Delete(int id, CancellationToken ct) { /* ... */ return NoContent(); }
    [HttpPost("{id:int}/approve")] public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest r, CancellationToken ct) { /* ... */ }
}

// Minimal API
var g = app.MapGroup("/api/claims");
g.MapGet("/{id:int}", async (int id, IClaimService s, CancellationToken ct) =>
    await s.GetByIdAsync(id, ct) is { } c ? Results.Ok(c) : Results.NotFound());
g.MapPost("/", async (CreateClaimRequest r, IClaimService s, CancellationToken ct) =>
    { var x = await s.CreateAsync(r, ct); return TypedResults.Created($"/api/claims/{x.Value!.ClaimId}", x.Value); });
```

**Checklist**

- [ ] Create entity, request DTOs and response DTO for a resource
- [ ] Write a service interface with async methods and a result type
- [ ] Implement a thread-safe in-memory store and register it as a singleton
- [ ] Return `201` + `Location` from POST using `CreatedAtRoute`
- [ ] Return `204` from PUT/DELETE and `404` for unknown ids
- [ ] Return `409` for invalid state transitions
- [ ] Model approve/reject as task endpoints
- [ ] Rebuild the same API with `MapGroup` and `TypedResults`
- [ ] Write a `.http` file covering every endpoint and every error path

**Interview questions (short answers)**

1. **What status code should a successful POST return?** `201 Created` with a `Location` header pointing to the new resource, usually with the resource in the body.
2. **`CreatedAtAction` vs `CreatedAtRoute`?** Both build the `Location` URL from routing; one uses an action name, the other a named route.
3. **PUT vs PATCH?** PUT replaces the resource's (editable) state with the full representation; PATCH applies a partial change.
4. **What should PUT return?** `204 No Content` (or `200` with the updated resource); `404` if it does not exist.
5. **Is DELETE idempotent?** Yes in effect: deleting twice leaves the same state, though the second call returns `404`.
6. **Why not return entities from the API?** Over-posting, leaking internal fields, serialization cycles and coupling the API contract to the database schema.
7. **Why are approve/reject separate endpoints?** They are business operations with rules and permissions; a generic status update would bypass them.
8. **What is JSON Patch?** RFC 6902 format: an array of operations (`add`, `remove`, `replace`, `move`, `copy`, `test`) with JSON Pointer paths, sent with `application/json-patch+json`.
9. **Why must an in-memory store be a singleton?** Scoped or transient instances are recreated per request or injection, so data would not persist between requests.
10. **Why lock around a `List<T>`?** It is not thread-safe, and requests run concurrently; compound check-then-act operations also need atomicity.
11. **What does `[ApiController]` add?** Automatic 400 on invalid model state, binding source inference, attribute routing requirement and ProblemDetails for error responses.
12. **What happens if an action returns `Ok(null)`?** The response becomes `204 No Content` by default, which hides a missing resource; return `NotFound()` instead.
13. **Should an empty list return 404?** No. The collection exists; return `200` with `[]`.
14. **`409` vs `422` for business rule failures?** `409` means conflict with the resource's current state; `422` means the content is understood but semantically invalid. Pick one convention and document it.
15. **Why pass `CancellationToken` into actions?** So work stops when the client disconnects, saving server and database resources.
