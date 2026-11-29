# Capstone: Building the Complete Claims API

This page ties the whole section together: one production-style ClaimsApi built in 15 milestones, from an empty solution to a tested, containerised, deployed API on .NET 10. Each milestone shows only the key code and points to the page that explains it in depth.

## 1. What We Are Building

**Features of the finished API**

- Claims CRUD plus `approve` / `reject` workflow with domain rules (only Pending claims change state; `0 < ApprovedAmount <= Amount`; `ClaimDate` inside the policy period).
- Filtering, sorting and pagination on `GET /api/claims` with a `PagedResult<ClaimDto>`.
- EF Core on SQL Server (`TechNotesDb`), migrations and seed data matching the SQL section.
- FluentValidation, ProblemDetails for every error, a `GlobalExceptionHandler`.
- JWT login with roles `Admin`, `ClaimsOfficer`, `Viewer` and policies `CanViewClaims`, `CanEditClaims`, `CanApproveClaims`, `AdminOnly`.
- `HybridCache` and output caching for hospitals, per-user rate limiting.
- OpenAPI document + Scalar UI, structured logging, health checks, OpenTelemetry.
- A background job that auto-rejects stale Pending claims.
- Unit tests and integration tests (WebApplicationFactory + Testcontainers), Dockerfile, GitHub Actions CI/CD.

```mermaid
flowchart LR
    Client[Client / .http file] --> P
    subgraph Api[ClaimsApi.Api]
      P[Pipeline: ExceptionHandler, HTTPS, AuthN, AuthZ, RateLimiter, OutputCache] --> E[Minimal API endpoints<br/>/api/auth, /api/claims, /api/hospitals]
    end
    E --> S[ClaimsApi.Application<br/>ClaimService, HospitalService, validators]
    S --> D[ClaimsApi.Domain<br/>Claim.Approve / Reject]
    S --> I[ClaimsApi.Infrastructure<br/>ClaimsDbContext, TokenService, jobs]
    I --> DB[(SQL Server<br/>TechNotesDb)]
    S --> HC[HybridCache<br/>memory + optional Redis]
    J[ClaimAutoRejectService] --> DB
    Api --> OT[OpenTelemetry<br/>OTLP exporter]
```

## 2. The Final Solution Tree

Clean-Architecture-lite: four projects with dependencies pointing inwards (Api → Application/Infrastructure → Domain), no MediatR, no repository layer over EF Core. See the Clean Architecture & Project Design page for the reasoning.

```text
ClaimsApi.slnx
src/
  ClaimsApi.Domain/
    Entities/Claim.cs, Policy.cs, Patient.cs, Hospital.cs
    Enums/ClaimStatus.cs
    Exceptions/DomainException.cs              // + InvalidClaimStateException
  ClaimsApi.Application/
    Abstractions/IClaimsDbContext.cs
    Common/NotFoundException.cs, PagedResult.cs
    Claims/ClaimDto.cs, Requests.cs, ClaimQuery.cs, ClaimMappings.cs,
           ClaimSorting.cs, IClaimService.cs, ClaimService.cs, Validators.cs
    Hospitals/HospitalDto.cs, HospitalService.cs
    DependencyInjection.cs                     // AddApplication()
  ClaimsApi.Infrastructure/
    Data/ClaimsDbContext.cs, Configurations/*.cs, SeedData.cs, Migrations/
    Auth/AppUser.cs, JwtOptions.cs, TokenService.cs
    Jobs/ClaimAutoRejectService.cs
    DependencyInjection.cs                     // AddInfrastructure(config)
  ClaimsApi.Api/
    Endpoints/AuthEndpoints.cs, ClaimEndpoints.cs, HospitalEndpoints.cs
    Filters/ValidationFilter.cs
    Middleware/GlobalExceptionHandler.cs
    Program.cs, appsettings.json, ClaimsApi.http
tests/
  ClaimsApi.UnitTests/
  ClaimsApi.IntegrationTests/
Dockerfile
.github/workflows/claimsapi.yml
```

## 3. Milestone 1: Solution Setup and Program.cs Skeleton

```bash
dotnet new sln -n ClaimsApi                       # .slnx by default with the .NET 10 SDK
dotnet new classlib -n ClaimsApi.Domain         -o src/ClaimsApi.Domain
dotnet new classlib -n ClaimsApi.Application    -o src/ClaimsApi.Application
dotnet new classlib -n ClaimsApi.Infrastructure -o src/ClaimsApi.Infrastructure
dotnet new webapi   -n ClaimsApi.Api            -o src/ClaimsApi.Api      # minimal APIs by default
dotnet new xunit    -n ClaimsApi.UnitTests        -o tests/ClaimsApi.UnitTests
dotnet new xunit    -n ClaimsApi.IntegrationTests -o tests/ClaimsApi.IntegrationTests
dotnet sln add src/ClaimsApi.Domain src/ClaimsApi.Application src/ClaimsApi.Infrastructure src/ClaimsApi.Api tests/ClaimsApi.UnitTests tests/ClaimsApi.IntegrationTests

dotnet add src/ClaimsApi.Application    reference src/ClaimsApi.Domain
dotnet add src/ClaimsApi.Infrastructure reference src/ClaimsApi.Application
dotnet add src/ClaimsApi.Api            reference src/ClaimsApi.Application src/ClaimsApi.Infrastructure
dotnet add tests/ClaimsApi.UnitTests        reference src/ClaimsApi.Domain src/ClaimsApi.Application
dotnet add tests/ClaimsApi.IntegrationTests reference src/ClaimsApi.Api
```

Shared settings go in a root `Directory.Build.props` (`net10.0`, `Nullable`, `TreatWarningsAsErrors`). `Program.cs` starts as a skeleton (`AddApplication()`, `AddInfrastructure(config)`, `AddOpenApi()`, `MapClaimEndpoints()`) and grows milestone by milestone into the final version in section 18.

## 4. Milestone 2: Domain Entities with Business Rules

The domain project has no package references. `Claim` guards its own state; `Patient`, `Policy` and `Hospital` are the shapes from the shared brief.

```csharp
namespace ClaimsApi.Domain.Exceptions;

public class DomainException(string message) : Exception(message);                        // -> 422
public sealed class InvalidClaimStateException(string message) : DomainException(message);  // -> 409
```

```csharp
namespace ClaimsApi.Domain.Entities;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; private set; }
    public int PolicyId { get; private set; }
    public Policy? Policy { get; private set; }
    public int HospitalId { get; private set; }
    public Hospital? Hospital { get; private set; }
    public DateOnly ClaimDate { get; private set; }
    public decimal Amount { get; private set; }
    public decimal? ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    private Claim() { }                                    // for EF Core

    public static Claim Create(Policy policy, int hospitalId, DateOnly claimDate, decimal amount)
    {
        if (amount <= 0)
            throw new DomainException("Amount must be greater than 0.");
        if (claimDate < policy.StartDate || claimDate > policy.EndDate)
            throw new DomainException(
                $"ClaimDate must be between {policy.StartDate:yyyy-MM-dd} and {policy.EndDate:yyyy-MM-dd}.");

        return new Claim { PolicyId = policy.PolicyId, Policy = policy, HospitalId = hospitalId,
                           ClaimDate = claimDate, Amount = amount };
    }

    public void Approve(decimal approvedAmount)
    {
        EnsurePending("approved");
        if (approvedAmount <= 0 || approvedAmount > Amount)
            throw new DomainException($"ApprovedAmount must be > 0 and <= {Amount}.");
        (ApprovedAmount, Status) = (approvedAmount, ClaimStatus.Approved);
    }

    public void Reject()
    {
        EnsurePending("rejected");
        (ApprovedAmount, Status) = (0, ClaimStatus.Rejected);
    }

    private void EnsurePending(string action)
    {
        if (Status != ClaimStatus.Pending)
            throw new InvalidClaimStateException(
                $"Claim {ClaimId} is {Status}; only Pending claims can be {action}.");
    }
    // Update(...) calls EnsurePending("edited") and re-checks the Create rules
}
```

## 5. Milestone 3: EF Core, Configurations, Migrations and Seeding

```bash
dotnet add src/ClaimsApi.Infrastructure package Microsoft.EntityFrameworkCore.SqlServer
dotnet add src/ClaimsApi.Application    package Microsoft.EntityFrameworkCore      # for DbSet in IClaimsDbContext
dotnet add src/ClaimsApi.Api            package Microsoft.EntityFrameworkCore.Design
dotnet tool install --global dotnet-ef
```

```csharp
// Application/Abstractions/IClaimsDbContext.cs exposes Claims, Policies, Hospitals and SaveChangesAsync
// Infrastructure/Data/ClaimsDbContext.cs
public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options)
    : DbContext(options), IClaimsDbContext
{
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<Policy> Policies => Set<Policy>();
    public DbSet<Hospital> Hospitals => Set<Hospital>();
    public DbSet<Claim> Claims => Set<Claim>();
    public DbSet<AppUser> Users => Set<AppUser>();

    protected override void OnModelCreating(ModelBuilder modelBuilder) =>
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
}

// Infrastructure/Data/Configurations/ClaimConfiguration.cs
public sealed class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.ToTable("Claims");
        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
        b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10);
        b.HasIndex(c => new { c.Status, c.ClaimDate });               // list filter + auto-reject job
        b.HasOne(c => c.Policy).WithMany(p => p.Claims).HasForeignKey(c => c.PolicyId);
        b.HasOne(c => c.Hospital).WithMany().HasForeignKey(c => c.HospitalId);

        b.HasData(SeedData.Claims);      // anonymous objects: works with private setters
    }
}

// Infrastructure/Data/SeedData.cs (the SQL section's seed rows)
public static class SeedData
{
    public static readonly object[] Claims =
    [
        new { ClaimId = 1001, PolicyId = 1, HospitalId = 1, ClaimDate = new DateOnly(2025, 5, 10),  Amount = 45000m,  ApprovedAmount = (decimal?)40000m,  Status = ClaimStatus.Settled },
        new { ClaimId = 1002, PolicyId = 1, HospitalId = 2, ClaimDate = new DateOnly(2025, 9, 2),   Amount = 120000m, ApprovedAmount = (decimal?)null,    Status = ClaimStatus.Pending },
        // 1003-1006 exactly as in the Sample Database page
        new { ClaimId = 1007, PolicyId = 4, HospitalId = 1, ClaimDate = new DateOnly(2025, 11, 5),  Amount = 15000m,  ApprovedAmount = (decimal?)null,    Status = ClaimStatus.Pending },
    ];
    // Patients (101-105), Policies (1-4) and Hospitals (1-4) follow the same pattern
}
```

```bash
dotnet ef migrations add InitialCreate --project src/ClaimsApi.Infrastructure \
    --startup-project src/ClaimsApi.Api --output-dir Data/Migrations
dotnet ef database update --project src/ClaimsApi.Infrastructure --startup-project src/ClaimsApi.Api
```

- `"ClaimsDb"` points at `TechNotesDb`. If the SQL section's script already created the tables, drop them or make `InitialCreate` a **baseline** (empty `Up`).
- `HasData` emits `SET IDENTITY_INSERT` for explicit keys, so the next new claim gets id **1008**.
- Login users are seeded at runtime with `UseAsyncSeeding` (EF Core 9+; implement `UseSeeding` too, the EF tools call it), hashing a password from user secrets (`Seed:DefaultPassword`). Hashes never go in a migration.
- Development calls `MigrateAsync()` at startup; production runs a migration bundle in the pipeline (milestone 15).

## 6. Milestone 4: DTOs and Mapping

```csharp
namespace ClaimsApi.Application.Claims;

public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
    DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);
public record CreateClaimRequest(int PolicyId, int HospitalId, DateOnly ClaimDate, decimal Amount);
public record UpdateClaimRequest(int HospitalId, DateOnly ClaimDate, decimal Amount);
public record ApproveClaimRequest(decimal ApprovedAmount);

public sealed record PagedResult<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages => (int)Math.Ceiling(TotalCount / (double)PageSize);
}

public record ClaimQuery
{
    public ClaimStatus? Status { get; init; }
    public int? HospitalId { get; init; }
    public int? PolicyId { get; init; }
    public decimal? MinAmount { get; init; }
    public decimal? MaxAmount { get; init; }
    public DateOnly? FromDate { get; init; }
    public DateOnly? ToDate { get; init; }
    public string? SortBy { get; init; } = "claimDate";
    public string? SortDir { get; init; } = "desc";
    public int Page { get; init; } = 1;
    public int PageSize { get; init; } = 20;
    public const int MaxPageSize = 100;
}

public static class ClaimMappings
{
    // Used inside Select: EF Core translates the navigation access into JOINs and reads only these columns
    public static readonly Expression<Func<Claim, ClaimDto>> ToDto = c => new ClaimDto(
        c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
        c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString());
}
```

Manual mapping with a projection expression: no mapping library, no over-fetching, compile-time checked (see the DTOs & Mapping page). `ClaimSorting.ApplySorting` is the whitelist from the Filtering, Sorting & Pagination page.

## 7. Milestone 5: The Claims Service and Endpoint Group

```csharp
public sealed class ClaimService(IClaimsDbContext db, ILogger<ClaimService> logger) : IClaimService
{
    public async Task<PagedResult<ClaimDto>> GetPagedAsync(ClaimQuery q, CancellationToken ct)
    {
        var query = db.Claims.AsNoTracking();
        if (q.Status is { } s)      query = query.Where(c => c.Status == s);
        if (q.HospitalId is { } h)  query = query.Where(c => c.HospitalId == h);
        if (q.PolicyId is { } p)    query = query.Where(c => c.PolicyId == p);
        if (q.MinAmount is { } min) query = query.Where(c => c.Amount >= min);
        if (q.MaxAmount is { } max) query = query.Where(c => c.Amount <= max);
        if (q.FromDate is { } from) query = query.Where(c => c.ClaimDate >= from);
        if (q.ToDate is { } to)     query = query.Where(c => c.ClaimDate <= to);

        var pageSize = Math.Clamp(q.PageSize, 1, ClaimQuery.MaxPageSize);
        var total = await query.CountAsync(ct);
        var items = await query.ApplySorting(q.SortBy, q.SortDir)
            .Skip((q.Page - 1) * pageSize).Take(pageSize)
            .Select(ClaimMappings.ToDto)
            .ToListAsync(ct);

        return new PagedResult<ClaimDto>(items, q.Page, pageSize, total);
    }

    public Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct) =>
        db.Claims.AsNoTracking().Where(c => c.ClaimId == id)
                 .Select(ClaimMappings.ToDto).FirstOrDefaultAsync(ct);

    public async Task<ClaimDto> CreateAsync(CreateClaimRequest r, CancellationToken ct)
    {
        var policy = await db.Policies.FindAsync([r.PolicyId], ct)
            ?? throw new DomainException($"Policy {r.PolicyId} does not exist.");
        if (!await db.Hospitals.AnyAsync(h => h.HospitalId == r.HospitalId, ct))
            throw new DomainException($"Hospital {r.HospitalId} does not exist.");

        var claim = Claim.Create(policy, r.HospitalId, r.ClaimDate, r.Amount);
        db.Claims.Add(claim);
        await db.SaveChangesAsync(ct);
        return (await GetByIdAsync(claim.ClaimId, ct))!;      // re-read as a DTO with names
    }

    public async Task<ClaimDto> ApproveAsync(int id, ApproveClaimRequest r, CancellationToken ct)
    {
        var claim = await LoadAsync(id, ct);
        claim.Approve(r.ApprovedAmount);                   // domain rules
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Approved claim {ClaimId} for {ApprovedAmount}", id, r.ApprovedAmount);
        return (await GetByIdAsync(id, ct))!;
    }

    // RejectAsync, UpdateAsync and DeleteAsync follow the same Load -> domain method -> Save shape

    private async Task<Claim> LoadAsync(int id, CancellationToken ct) =>
        await db.Claims.FindAsync([id], ct) ?? throw new NotFoundException($"Claim {id} was not found.");
}
```

```csharp
namespace ClaimsApi.Api.Endpoints;

public static class ClaimEndpoints
{
    public static IEndpointRouteBuilder MapClaimEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/claims")
            .WithTags("Claims")
            .RequireAuthorization("CanViewClaims")
            .RequireRateLimiting("per-user");

        group.MapGet("/", GetAll).AddEndpointFilter<ValidationFilter<ClaimQuery>>();
        group.MapGet("/{id:int}", GetById).WithName("GetClaimById");

        group.MapPost("/", Create)
             .RequireAuthorization("CanEditClaims")
             .AddEndpointFilter<ValidationFilter<CreateClaimRequest>>();
        group.MapPut("/{id:int}", Update)
             .RequireAuthorization("CanEditClaims")
             .AddEndpointFilter<ValidationFilter<UpdateClaimRequest>>();
        group.MapDelete("/{id:int}", Delete).RequireAuthorization("AdminOnly");

        group.MapPost("/{id:int}/approve", Approve)
             .RequireAuthorization("CanApproveClaims")
             .AddEndpointFilter<ValidationFilter<ApproveClaimRequest>>();
        group.MapPost("/{id:int}/reject", Reject).RequireAuthorization("CanApproveClaims");

        // GET /api/policies/{policyId}/claims reuses GetPagedAsync with q with { PolicyId = policyId }
        return app;
    }

    static async Task<Ok<PagedResult<ClaimDto>>> GetAll(
        [AsParameters] ClaimQuery query, IClaimService service, CancellationToken ct) =>
        TypedResults.Ok(await service.GetPagedAsync(query, ct));

    static async Task<Results<Ok<ClaimDto>, NotFound>> GetById(
        int id, IClaimService service, CancellationToken ct) =>
        await service.GetByIdAsync(id, ct) is { } dto ? TypedResults.Ok(dto) : TypedResults.NotFound();

    static async Task<CreatedAtRoute<ClaimDto>> Create(
        CreateClaimRequest request, IClaimService service, CancellationToken ct)
    {
        var dto = await service.CreateAsync(request, ct);
        return TypedResults.CreatedAtRoute(dto, "GetClaimById", new { id = dto.ClaimId });
    }

    static async Task<Ok<ClaimDto>> Approve(int id, ApproveClaimRequest request, IClaimService service, CancellationToken ct) =>
        TypedResults.Ok(await service.ApproveAsync(id, request, ct));

    // Update -> Ok<ClaimDto>, Reject -> Ok<ClaimDto>, Delete -> NoContent: same one-line shape
}
```

`TypedResults` with `Results<...>` gives compile-time checked responses and accurate OpenAPI metadata. Errors (404 from `NotFoundException`, 409, 422) come from the exception handler in milestone 7, so handlers stay short. The "officers see only their own hospital" resource rule from the Authorization page is left out to keep the capstone readable.

## 8. Milestone 6: Validation

FluentValidation keeps input rules next to the DTOs in the Application project; a generic endpoint filter runs them and returns `400` with a `ValidationProblem`. (.NET 10's `builder.Services.AddValidation()` with data annotations is the no-library alternative; see the Validation page.)

```csharp
// Application/Claims/Validators.cs
public sealed class CreateClaimRequestValidator : AbstractValidator<CreateClaimRequest>
{
    public CreateClaimRequestValidator()
    {
        RuleFor(x => x.PolicyId).GreaterThan(0);
        RuleFor(x => x.HospitalId).GreaterThan(0);
        RuleFor(x => x.Amount).GreaterThan(0).LessThanOrEqualTo(10_000_000);
        RuleFor(x => x.ClaimDate).NotEmpty();
    }
}

public sealed class ClaimQueryValidator : AbstractValidator<ClaimQuery>
{
    public ClaimQueryValidator()
    {
        RuleFor(x => x.SortBy).Must(ClaimSorting.IsValid)
            .WithMessage("sortBy must be one of: claimId, claimDate, amount, status.");
        RuleFor(x => x.SortDir).Must(d => d is null or "asc" or "desc");
        RuleFor(x => x.Page).GreaterThanOrEqualTo(1);
        RuleFor(x => x.PageSize).InclusiveBetween(1, ClaimQuery.MaxPageSize);
    }
}
// ApproveClaimRequestValidator: ApprovedAmount > 0. Registered in AddApplication() with
// services.AddValidatorsFromAssemblyContaining<CreateClaimRequestValidator>();
```

```csharp
// Api/Filters/ValidationFilter.cs
public sealed class ValidationFilter<T>(IValidator<T> validator) : IEndpointFilter where T : class
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        if (ctx.Arguments.OfType<T>().FirstOrDefault() is { } arg)
        {
            var result = await validator.ValidateAsync(arg, ctx.HttpContext.RequestAborted);
            if (!result.IsValid)
                return TypedResults.ValidationProblem(result.ToDictionary());
        }
        return await next(ctx);
    }
}
```

Split of responsibilities: **400** = malformed input (validator), **422** = business rule needing data (date outside the policy period, from the domain), **409** = wrong state (approving a Settled claim).

## 9. Milestone 7: Global Error Handling with ProblemDetails

The `GlobalExceptionHandler` from the Error Handling page, mapped to this solution's exceptions:

```csharp
public sealed class GlobalExceptionHandler(
    IProblemDetailsService problemDetails, ILogger<GlobalExceptionHandler> logger, IHostEnvironment env)
    : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext http, Exception ex, CancellationToken ct)
    {
        var (status, title) = ex switch
        {
            NotFoundException            => (404, "Resource not found"),
            InvalidClaimStateException   => (409, "Conflict"),
            DomainException              => (422, "Business rule violated"),
            DbUpdateConcurrencyException => (409, "The record was modified by someone else"),
            _                            => (500, "An unexpected error occurred"),
        };

        // log (Error for 5xx), set http.Response.StatusCode, then IProblemDetailsService.TryWriteAsync
        // with Detail = ex.Message for 4xx (or in Development), a generic message for 500
        ...
    }
}
```

`AddProblemDetails` with `CustomizeProblemDetails` adds `traceId` to every error, including 401/403/404 produced by `UseStatusCodePages`.

## 10. Milestone 8: JWT Authentication and the `CanApproveClaims` Policy

```csharp
// Infrastructure/Auth/TokenService.cs
public sealed class TokenService(IOptions<JwtOptions> options, TimeProvider clock)
{
    private readonly JwtOptions _jwt = options.Value;

    public TokenResponse Create(AppUser user)
    {
        var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(
            [
                new(JwtRegisteredClaimNames.Sub, user.UserId.ToString()),
                new("name", user.UserName),
                .. user.Roles.Select(r => new System.Security.Claims.Claim("role", r)),
            ]),
            Issuer = _jwt.Issuer,
            Audience = _jwt.Audience,
            Expires = clock.GetUtcNow().AddMinutes(_jwt.AccessTokenMinutes).UtcDateTime,
            SigningCredentials = new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_jwt.SigningKey)), SecurityAlgorithms.HmacSha256),
        });
        return new TokenResponse(token, _jwt.AccessTokenMinutes * 60);
    }
}

public record LoginRequest(string UserName, string Password);
public record TokenResponse(string AccessToken, int ExpiresIn);    // refresh tokens: see the JWT page
```

Note the fully qualified `System.Security.Claims.Claim`: our entity is also called `Claim`.

```csharp
// Api/Endpoints/AuthEndpoints.cs
app.MapPost("/api/auth/login", async Task<Results<Ok<TokenResponse>, UnauthorizedHttpResult>> (
        LoginRequest req, IUserService users, TokenService tokens, CancellationToken ct) =>
    await users.ValidateCredentialsAsync(req.UserName, req.Password, ct) is { } user
        ? TypedResults.Ok(tokens.Create(user))
        : TypedResults.Unauthorized())
   .AllowAnonymous()
   .RequireRateLimiting("login")
   .WithTags("Auth");
```

Policies (registered in `Program.cs`, milestone 18) use a **fallback policy**, so every endpoint requires a signed-in user unless it says `AllowAnonymous()`:

| Policy | Roles |
| --- | --- |
| `CanViewClaims` | Viewer, ClaimsOfficer, Admin |
| `CanEditClaims` | ClaimsOfficer, Admin |
| `CanApproveClaims` | ClaimsOfficer, Admin |
| `AdminOnly` | Admin |

The signing key lives in user secrets locally and in Key Vault / a secret store in production (`Jwt:SigningKey`, at least 32 bytes).

## 11. Milestone 9: Caching Hospitals with HybridCache and Output Caching

```csharp
// Application/Hospitals/HospitalService.cs
public sealed class HospitalService(HybridCache cache, IClaimsDbContext db)
{
    public ValueTask<List<HospitalDto>> GetAllAsync(CancellationToken ct) =>
        cache.GetOrCreateAsync(
            "hospitals:all",
            async token => await db.Hospitals.AsNoTracking().OrderBy(h => h.Name)
                .Select(h => new HospitalDto(h.HospitalId, h.Name, h.City)).ToListAsync(token),
            new HybridCacheEntryOptions { Expiration = TimeSpan.FromHours(1),
                                          LocalCacheExpiration = TimeSpan.FromMinutes(5) },
            tags: ["hospitals"],
            cancellationToken: ct);

    public ValueTask InvalidateAsync(CancellationToken ct) => cache.RemoveByTagAsync("hospitals", ct);
}

// Api/Endpoints/HospitalEndpoints.cs
app.MapGet("/api/hospitals", async (HospitalService s, CancellationToken ct) => TypedResults.Ok(await s.GetAllAsync(ct)))
   .AllowAnonymous()                 // public reference data
   .CacheOutput("Hospitals")         // whole HTTP response cached, tag "hospitals"
   .RequireRateLimiting("per-user")
   .WithTags("Hospitals");
```

- `HybridCache` (.NET 9+) caches the **data** (stampede protection, L1 memory + optional L2 Redis via `AddStackExchangeRedisCache`). Other code, such as validation that a hospital exists, can reuse it.
- Output caching caches the **response**. The default policy does not cache requests that carry an `Authorization` header, one more reason this endpoint is anonymous.
- When hospitals change: `await hospitalService.InvalidateAsync(ct)` and `await outputCacheStore.EvictByTagAsync("hospitals", ct)`.

## 12. Milestone 10: Rate Limiting

Two policies: `per-user` partitions by the `sub` claim (or IP for anonymous callers), `login` is strict per IP to slow down password guessing. Rejections return `429` with `Retry-After` (see the Rate Limiting page). The registration is in the final `Program.cs`.

## 13. Milestone 11: OpenAPI and Scalar

```bash
dotnet add src/ClaimsApi.Api package Scalar.AspNetCore
```

`AddOpenApi()` (built in since .NET 9) generates `/openapi/v1.json`; `MapScalarApiReference()` serves an interactive UI at `/scalar/v1`. Both are mapped in Development only. Add a document transformer that declares the Bearer security scheme so the UI can send tokens (see the API Documentation (OpenAPI) page), and describe endpoints with `.WithSummary(...)` and `TypedResults` so response types appear automatically.

## 14. Milestone 12: Logging, Health Checks and OpenTelemetry

- **Logging:** the built-in `ILogger` with message templates (`"Approved claim {ClaimId}"`), never string interpolation; JSON console output in containers (`builder.Logging.AddJsonConsole()` in Production).
- **Health checks:** `/health/live` (process only) and `/health/ready` (SQL Server via `AddDbContextCheck<ClaimsDbContext>`), both anonymous and excluded from rate limiting.
- **OpenTelemetry:** traces and metrics for ASP.NET Core, HttpClient and EF Core plus a custom `ClaimsApi` meter, exported over OTLP. Locally, point `OTEL_EXPORTER_OTLP_ENDPOINT` at the standalone Aspire dashboard container, or run the API from an Aspire AppHost (see the Microservices with .NET Aspire page).

```bash
docker run --rm -p 18888:18888 -p 4317:18889 mcr.microsoft.com/dotnet/aspire-dashboard
# then set OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317 for ClaimsApi
```

## 15. Milestone 13: Background Job — Auto-Reject Stale Pending Claims

`ClaimAutoRejectService` from the Background Services page lives in `Infrastructure/Jobs`. It creates a scope per run, uses `PeriodicTimer` and `TimeProvider`, and rejects Pending claims older than `MaxPendingDays` with one `ExecuteUpdateAsync`.

```json
// appsettings.json
"ClaimAutoReject": { "Enabled": true, "Interval": "1.00:00:00", "MaxPendingDays": 90 }
// appsettings.Development.json: keep the seed data stable while you test
"ClaimAutoReject": { "Enabled": false }
```

Design notes: `ExecuteUpdateAsync` bypasses `Claim.Reject()`, so keep the rule identical (Status = Rejected, ApprovedAmount = 0) or load and call the domain method for small batches. With several instances, run the job in one place only (a lock, a single worker instance, or Hangfire/Quartz with clustering).

## 16. Milestone 14: Tests

**Unit test (domain rule)**

```csharp
public class ClaimTests
{
    private static readonly Policy Policy = new()
        { PolicyId = 1, PatientId = 101, PolicyNo = "POL-1001",
          StartDate = new(2025, 4, 1), EndDate = new(2026, 3, 31) };

    [Fact]
    public void Approve_pending_claim_sets_status_and_amount()
    {
        var claim = Claim.Create(Policy, hospitalId: 2, new DateOnly(2025, 10, 20), 18000m);
        claim.Approve(15000m);
        Assert.Equal(ClaimStatus.Approved, claim.Status);
        Assert.Equal(15000m, claim.ApprovedAmount);
    }

    [Fact]
    public void Approving_twice_throws_invalid_state()
    {
        var claim = Claim.Create(Policy, 2, new DateOnly(2025, 10, 20), 18000m);
        claim.Approve(15000m);
        Assert.Throws<InvalidClaimStateException>(() => claim.Approve(1000m));
    }
}
```

**Integration test (real SQL Server in Docker)**

```csharp
public class SqlServerApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly MsSqlContainer _sql = new MsSqlBuilder().Build();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseSetting("ConnectionStrings:ClaimsDb", _sql.GetConnectionString());
        builder.UseSetting("ClaimAutoReject:Enabled", "false");
        builder.ConfigureTestServices(s => s.AddTestAuthentication());   // TestAuthHandler as default scheme
    }

    public async ValueTask InitializeAsync()                    // xUnit v3 signature (v2: Task)
    {
        await _sql.StartAsync();
        using var scope = Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<ClaimsDbContext>().Database.MigrateAsync();
    }

    public override async ValueTask DisposeAsync() { await _sql.DisposeAsync(); await base.DisposeAsync(); }
}

public class ApproveClaimTests(SqlServerApiFactory factory) : IClassFixture<SqlServerApiFactory>
{
    [Fact]
    public async Task Officer_can_approve_pending_claim()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add(TestAuthHandler.RoleHeader, "ClaimsOfficer");

        var response = await client.PostAsJsonAsync("/api/claims/1002/approve", new ApproveClaimRequest(100000m));

        response.EnsureSuccessStatusCode();
        var dto = await response.Content.ReadFromJsonAsync<ClaimDto>();
        Assert.Equal("Approved", dto!.Status);
    }
    // Viewer_gets_403_on_approve: same shape with the "Viewer" role, assert HttpStatusCode.Forbidden
}
```

`AddTestAuthentication()` is a small helper that registers `TestAuthHandler` (from the Testing Web APIs page) as the default scheme; it signs the request in with the role from a header. Tests that change data should use their own claims (create, then approve) or reset the database (e.g. Respawn) so test order does not matter.

## 17. Milestone 15: Dockerfile, GitHub Actions and Deploy

```dockerfile
# Dockerfile (repo root)
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props ./
COPY src/ClaimsApi.Domain/*.csproj         src/ClaimsApi.Domain/
COPY src/ClaimsApi.Application/*.csproj    src/ClaimsApi.Application/
COPY src/ClaimsApi.Infrastructure/*.csproj src/ClaimsApi.Infrastructure/
COPY src/ClaimsApi.Api/*.csproj            src/ClaimsApi.Api/
RUN dotnet restore src/ClaimsApi.Api/ClaimsApi.Api.csproj
COPY src/ src/
RUN dotnet publish src/ClaimsApi.Api/ClaimsApi.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS final
WORKDIR /app
COPY --from=build /app .
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "ClaimsApi.Api.dll"]
```

```yaml
# .github/workflows/claimsapi.yml
name: claimsapi
on: { push: { branches: [main] }, pull_request: {} }
jobs:
  build-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '10.0.x' }
      - run: dotnet restore
      - run: dotnet build --no-restore -c Release
      - run: dotnet test --no-build -c Release    # Testcontainers uses the runner's Docker
  deploy:
    needs: build-test
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '10.0.x' }
      - run: |                                   # migrations first, then the new image
          dotnet tool install --global dotnet-ef
          dotnet ef migrations bundle --project src/ClaimsApi.Infrastructure --startup-project src/ClaimsApi.Api -o efbundle
          ./efbundle --connection "${{ secrets.CLAIMSDB_CONNECTION }}"
      - uses: azure/login@v2
        with: { creds: '${{ secrets.AZURE_CREDENTIALS }}' }
      - run: |
          az acr build -r ${{ vars.ACR_NAME }} -t claimsapi:${{ github.sha }} .
          az containerapp update -n claimsapi -g ${{ vars.RESOURCE_GROUP }} \
            --image ${{ vars.ACR_NAME }}.azurecr.io/claimsapi:${{ github.sha }}
```

Deploy target: Azure Container Apps (or App Service) with the connection string and `Jwt__SigningKey` as secrets (managed identity where possible) and probes on `/health/ready` and `/health/live`. Prefer OIDC federated credentials for `azure/login` over a stored JSON secret. See the Deployment page.

## 18. The Final `Program.cs`

```csharp
using System.Diagnostics;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using ClaimsApi.Api.Endpoints;
using ClaimsApi.Api.Middleware;
using ClaimsApi.Application;
using ClaimsApi.Infrastructure;
using ClaimsApi.Infrastructure.Auth;
using ClaimsApi.Infrastructure.Data;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);

// ---- Layers (DbContext, services, validators, TokenService, background job) ----
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddSingleton(TimeProvider.System);

// ---- Errors ----
builder.Services.AddProblemDetails(o => o.CustomizeProblemDetails = ctx =>
    ctx.ProblemDetails.Extensions["traceId"] = Activity.Current?.Id ?? ctx.HttpContext.TraceIdentifier);
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();

// ---- Authentication (JWT) ----
var jwt = builder.Configuration.GetSection(JwtOptions.Section).Get<JwtOptions>()
          ?? throw new InvalidOperationException("Jwt settings are missing.");
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false;                     // keep "sub", "name", "role" as issued
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidIssuer = jwt.Issuer,
            ValidAudience = jwt.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwt.SigningKey)),
            NameClaimType = "name",
            RoleClaimType = "role",
            ClockSkew = TimeSpan.FromSeconds(30),
        };
    });

// ---- Authorization (secure by default) ----
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("CanViewClaims",    p => p.RequireRole("Viewer", "ClaimsOfficer", "Admin"))
    .AddPolicy("CanEditClaims",    p => p.RequireRole("ClaimsOfficer", "Admin"))
    .AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"))
    .AddPolicy("AdminOnly",        p => p.RequireRole("Admin"));

// ---- Caching ----
builder.Services.AddHybridCache();
if (builder.Configuration.GetConnectionString("Redis") is { Length: > 0 } redis)
    builder.Services.AddStackExchangeRedisCache(o => o.Configuration = redis);   // becomes HybridCache L2
builder.Services.AddOutputCache(o =>
    o.AddPolicy("Hospitals", p => p.Expire(TimeSpan.FromMinutes(10)).Tag("hospitals")));

// ---- Rate limiting ----
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("per-user", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.User.FindFirstValue("sub") ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 100, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 5, Window = TimeSpan.FromMinutes(1) }));
    o.OnRejected = (ctx, _) =>
    {
        if (ctx.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retry))
            ctx.HttpContext.Response.Headers.RetryAfter = ((int)retry.TotalSeconds).ToString();
        return ValueTask.CompletedTask;
    };
});

// ---- OpenAPI ----
builder.Services.AddOpenApi();       // + a Bearer security scheme document transformer

// ---- Health checks and OpenTelemetry ----
builder.Services.AddHealthChecks()
    .AddCheck("self", () => Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckResult.Healthy(), tags: ["live"])
    .AddDbContextCheck<ClaimsDbContext>("database", tags: ["ready"]);

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("ClaimsApi"))
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation()
                       .AddEntityFrameworkCoreInstrumentation().AddSource("ClaimsApi"))
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddRuntimeInstrumentation().AddMeter("ClaimsApi"))
    .WithLogging()
    .UseOtlpExporter();              // reads OTEL_EXPORTER_OTLP_ENDPOINT

if (builder.Environment.IsProduction())
    builder.Logging.AddJsonConsole();

var app = builder.Build();

// ---- Pipeline (order matters) ----
app.UseExceptionHandler();
app.UseStatusCodePages();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi().AllowAnonymous();
    app.MapScalarApiReference().AllowAnonymous();
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<ClaimsDbContext>().Database.MigrateAsync();   // + user seeding
}
else
{
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.UseOutputCache();

// ---- Endpoints ----
app.MapAuthEndpoints();
app.MapClaimEndpoints();
app.MapHospitalEndpoints();

app.MapHealthChecks("/health/live",  new HealthCheckOptions { Predicate = c => c.Tags.Contains("live") }).AllowAnonymous();
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = c => c.Tags.Contains("ready") }).AllowAnonymous();

app.Run();

public partial class Program;      // for WebApplicationFactory<Program>; harmless if the SDK already generates it
```

**Api packages:** JwtBearer, OpenApi, `Scalar.AspNetCore`, `Microsoft.Extensions.Caching.Hybrid` and `.StackExchangeRedis`, `Microsoft.Extensions.Diagnostics.HealthChecks.EntityFrameworkCore`, `FluentValidation.DependencyInjectionExtensions`, and the OpenTelemetry hosting, OTLP exporter and instrumentation packages (the EF Core instrumentation is prerelease in some versions).

## 19. `.http` Walkthrough of the Main Flow

Assumes a fresh database with the seed data and `ClaimAutoReject:Enabled=false` in Development (otherwise the job rejects the old Pending seed claims at startup). The password comes from a private `http-client.env.json` entry, never the file itself.

```http
@host = https://localhost:7001

### 1. Login as a claims officer
# @name login
POST {{host}}/api/auth/login
Content-Type: application/json

{ "userName": "officer1", "password": "{{officerPassword}}" }

# Expected: 200 OK
# { "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...", "expiresIn": 900 }

@token = {{login.response.body.$.accessToken}}

### 2. Public reference data (no token, output cached)
GET {{host}}/api/hospitals

# Expected: 200 OK
# [ {"hospitalId":3,"name":"Apollo Plus","city":"Delhi"}, {"hospitalId":1,"name":"City Care","city":"Pune"},
#   {"hospitalId":2,"name":"Lifeline","city":"Mumbai"}, {"hospitalId":4,"name":"Sunrise","city":"Pune"} ]

### 3. List pending claims, largest first
GET {{host}}/api/claims?status=Pending&sortBy=amount&sortDir=desc&page=1&pageSize=10
Authorization: Bearer {{token}}

# Expected: 200 OK
# { "items": [
#     {"claimId":1002,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline",
#      "claimDate":"2025-09-02","amount":120000,"approvedAmount":null,"status":"Pending"},
#     {"claimId":1007,"policyNo":"POL-1004","patientName":"Kavya Nair","hospitalName":"City Care",
#      "claimDate":"2025-11-05","amount":15000,"approvedAmount":null,"status":"Pending"} ],
#   "page":1, "pageSize":10, "totalCount":2, "totalPages":1 }

### 4. Create a claim on POL-1001 at Lifeline
POST {{host}}/api/claims
Authorization: Bearer {{token}}
Content-Type: application/json

{ "policyId": 1, "hospitalId": 2, "claimDate": "2025-10-20", "amount": 18000 }

# Expected: 201 Created
# Location: https://localhost:7001/api/claims/1008
# {"claimId":1008,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline",
#  "claimDate":"2025-10-20","amount":18000,"approvedAmount":null,"status":"Pending"}

### 5. Approve it
POST {{host}}/api/claims/1008/approve
Authorization: Bearer {{token}}
Content-Type: application/json

{ "approvedAmount": 15000 }

# Expected: 200 OK  ... "claimId":1008, ... "approvedAmount":15000,"status":"Approved"

### 6. Fetch it
GET {{host}}/api/claims/1008
Authorization: Bearer {{token}}

# Expected: 200 OK
# {"claimId":1008,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline",
#  "claimDate":"2025-10-20","amount":18000,"approvedAmount":15000,"status":"Approved"}

### 7. Approve again -> state conflict
POST {{host}}/api/claims/1008/approve
Authorization: Bearer {{token}}
Content-Type: application/json

{ "approvedAmount": 1000 }

# Expected: 409 Conflict (application/problem+json)
# { "title":"Conflict", "status":409,
#   "detail":"Claim 1008 is Approved; only Pending claims can be approved.", "traceId":"00-..." }

### 8. Invalid input -> validation
POST {{host}}/api/claims
Authorization: Bearer {{token}}
Content-Type: application/json

{ "policyId": 1, "hospitalId": 2, "claimDate": "2025-10-20", "amount": -5 }

# Expected: 400 Bad Request
# { "title":"One or more validation errors occurred.", "status":400,
#   "errors": { "Amount": ["'Amount' must be greater than '0'."] } }

### 9. Date outside the policy period (POL-1003 ended 2024-12-31)
POST {{host}}/api/claims
Authorization: Bearer {{token}}
Content-Type: application/json

{ "policyId": 3, "hospitalId": 3, "claimDate": "2025-06-01", "amount": 5000 }

# Expected: 422 Unprocessable Entity, "detail":"ClaimDate must be between 2024-01-01 and 2024-12-31."

### 10. No token
GET {{host}}/api/claims/1001
# Expected: 401 Unauthorized (a Viewer token on /approve gives 403 Forbidden)
```

## 20. How Each Milestone Maps to the Section's Pages

| Milestone | What it adds | Pages |
| --- | --- | --- |
| 1. Setup, Program.cs | Solution, projects, pipeline skeleton | Introduction to ASP.NET Core Web API; Project Structure and Program.cs; Minimal APIs |
| 2. Domain | `Claim.Approve/Reject`, domain exceptions | Building a CRUD API; Clean Architecture & Project Design |
| 3. EF Core | DbContext, configurations, migrations, seeding | Entity Framework Core with SQL Server; EF Core In Depth |
| 4. DTOs and mapping | Records, projection expression | DTOs and Mapping |
| 5. Endpoints | Route group, TypedResults, filtering/sorting/paging | Minimal APIs; Model Binding; Returning Responses and Status Codes; Filtering, Sorting & Pagination; Async Programming in APIs |
| 6. Validation | FluentValidation + endpoint filter | Validation |
| 7. Errors | `GlobalExceptionHandler`, ProblemDetails | Error Handling; Middleware and Request Pipeline |
| 8. Auth | JWT login, fallback and named policies | Authentication with JWT; Authorization; API Security Essentials |
| 9. Caching | HybridCache, output caching | Caching |
| 10. Rate limiting | `per-user`, `login` policies | Rate Limiting |
| 11. OpenAPI | Document + Scalar | API Documentation (OpenAPI) |
| 12. Observability | Logging, health checks, OpenTelemetry | Logging; Health Checks & Observability; Configuration and Options Pattern |
| 13. Background job | `ClaimAutoRejectService` | Background Services; Dependency Injection |
| 14. Tests | xUnit, WebApplicationFactory, Testcontainers | Testing Web APIs |
| 15. Ship | Dockerfile, CI/CD, Azure | Deployment; Performance |
| Next steps | Versioning, external calls, real-time, services | API Versioning; Calling Other APIs; Real-Time and Files; gRPC Services; GraphQL with Hot Chocolate; Microservices with .NET Aspire |

## 21. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Business rules live in the domain (`Claim.Approve`), input rules in validators, HTTP concerns in the Api project.
- Status codes follow one convention: 400 invalid input, 401 no/invalid token, 403 wrong role, 404 missing, 409 wrong state, 422 business rule, 429 throttled, 500 unexpected (ProblemDetails with `traceId` for all).
- Secure by default: a fallback policy requires authentication; public endpoints opt out with `AllowAnonymous()`.
- Read endpoints project straight to DTOs with `AsNoTracking()`; writes load the entity, call a domain method, then save.
- Cache reference data (hospitals) at two levels: HybridCache for data, output caching for responses, both invalidated by tag.
- Seed reference data with `HasData` (migrations) and users at runtime (`UseAsyncSeeding`), never passwords in source.
- Integration tests run against real SQL Server via Testcontainers with a fake auth handler.
- Migrations run as a bundle in the pipeline before the new image is deployed.

**Cheat sheet**

```csharp
// Layers
builder.Services.AddApplication();                      // services + validators
builder.Services.AddInfrastructure(builder.Configuration);   // DbContext, TokenService, jobs

// Endpoint group
var g = app.MapGroup("/api/claims").RequireAuthorization("CanViewClaims").RequireRateLimiting("per-user");
g.MapGet("/", ([AsParameters] ClaimQuery q, IClaimService s, CancellationToken ct) => s.GetPagedAsync(q, ct))
 .AddEndpointFilter<ValidationFilter<ClaimQuery>>();
g.MapPost("/{id:int}/approve", Approve).RequireAuthorization("CanApproveClaims")
 .AddEndpointFilter<ValidationFilter<ApproveClaimRequest>>();

// Pipeline order
app.UseExceptionHandler(); app.UseStatusCodePages(); app.UseHttpsRedirection();
app.UseAuthentication(); app.UseAuthorization(); app.UseRateLimiter(); app.UseOutputCache();

// CLI: dotnet ef migrations add InitialCreate | dotnet ef migrations bundle | dotnet test | docker build -t claimsapi .
```

**Checklist**

- [ ] Create the five-project solution with the correct references
- [ ] Implement `Claim.Create/Approve/Reject` with domain exceptions and unit tests
- [ ] Configure EF Core, run `InitialCreate` against `TechNotesDb`, seed the SQL section's data
- [ ] Build the claims endpoint group with filtering, sorting and pagination
- [ ] Add FluentValidation via an endpoint filter and the `GlobalExceptionHandler`
- [ ] Add JWT login, the fallback policy and `CanApproveClaims`
- [ ] Cache hospitals with HybridCache and output caching; add rate limiting
- [ ] Expose OpenAPI + Scalar, health checks and OpenTelemetry
- [ ] Run the auto-reject job and write integration tests with Testcontainers
- [ ] Containerise, build in GitHub Actions and deploy with a migration bundle

**Interview questions (short answers)**

1. **Why Clean-Architecture-lite instead of MediatR and repositories?** The API is small; four projects give clear dependencies and testability, and `DbContext` already is a unit of work. Extra layers would be ceremony.
2. **Why minimal APIs over controllers here?** Less code, route groups for shared auth and rate limits, `TypedResults` for checked responses and accurate OpenAPI. Controllers would be equally valid.
3. **Exceptions or `ServiceResult<T>` for errors?** The capstone throws domain exceptions mapped centrally, keeping handlers tiny; a result type makes failures explicit in signatures. Either is fine if used consistently.
4. **Why put `Approve` on the entity?** The rule cannot be bypassed by setting `Status`, applies everywhere the entity is used, and is unit-testable without HTTP or a database.
5. **400 vs 409 vs 422 in this API?** 400 for malformed input caught by validators, 409 when the claim is in the wrong state, 422 when valid input breaks a business rule (date outside the policy period).
6. **How is authorization designed?** JWT bearer with roles; a fallback policy requires authentication everywhere; named policies (`CanViewClaims`, `CanEditClaims`, `CanApproveClaims`, `AdminOnly`) are attached per endpoint or group.
7. **Why cache hospitals and not claims?** Hospitals are small, rarely change and are read constantly; claims change state and stale data could cause wrong decisions.
8. **Why is `/api/hospitals` anonymous?** It is public reference data, and the default output cache policy does not cache authenticated requests.
9. **How do you seed users safely?** At runtime with `UseAsyncSeeding`, hashing a password read from user secrets or a secret store; never hard-coded or in a migration.
10. **How are migrations applied in production?** A migration bundle runs in the pipeline before deployment, not `Migrate()` on startup, which races with multiple instances and needs DDL rights for the app.
11. **Why Testcontainers instead of EF Core InMemory?** It runs real SQL Server, so translations, constraints, identity seeding and decimal precision behave as in production.
12. **What could go wrong with the background job on several instances?** It runs once per instance; use a distributed lock, a single worker or a scheduler with clustering, and keep the job idempotent.
13. **How would you scale this design?** Stateless instances behind a load balancer, Redis as HybridCache L2, a distributed rate limiter or gateway limits, read replicas, and only later split into services (see the Microservices with .NET Aspire page).
14. **What would you add next?** Refresh tokens, resource-based authorization (officer's own hospital), optimistic concurrency with `rowversion`, API versioning, idempotency keys on POST, and audit logging.
