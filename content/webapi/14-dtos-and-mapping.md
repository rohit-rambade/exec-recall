# DTOs & Mapping

Why ClaimsApi never exposes its EF Core entities, how to design request and response DTOs (as records), and the ways to map between entities and DTOs: manual extension methods, projection inside EF queries, and mapping libraries (Mapster, AutoMapper, Mapperly), with a comparison and guidance on where mapping belongs.

## 1. Why Never Expose Entities

A DTO (Data Transfer Object) is a simple type that defines exactly what crosses the API boundary. Entities define what is stored. Mixing them causes five classic problems.

**1. Over-posting (mass assignment).** Binding a request straight to an entity lets clients set fields they should not:

```csharp
// BAD
[HttpPost]
public async Task<IActionResult> Create(Claim claim)          // entity as input
{
    db.Claims.Add(claim);
    await db.SaveChangesAsync();
    return Ok(claim);
}
```

```http
POST /api/claims
Content-Type: application/json

{ "policyId": 1, "hospitalId": 2, "claimDate": "2025-10-20", "amount": 18000,
  "status": "Approved", "approvedAmount": 18000 }
```

The client just approved its own claim. With `CreateClaimRequest(PolicyId, HospitalId, ClaimDate, Amount)` those fields do not exist, so they cannot be bound.

**2. Leaking internal fields.** Entities grow: `RowVersion`, `IsDeleted`, `DeletedAtUtc`, internal notes, fraud scores, audit columns. Every new column silently becomes part of the public API.

**3. Serialization cycles.** `Claim.Policy.Claims[0].Policy...` makes System.Text.Json throw:

```text
System.Text.Json.JsonException: A possible object cycle was detected.
```

`ReferenceHandler.IgnoreCycles` hides the symptom but still dumps whatever navigations happen to be loaded.

**4. Coupling the API to the database.** Renaming a column, splitting a table or changing `Status` storage would break every client. A DTO lets the schema evolve while the contract stays stable (or is versioned deliberately).

**5. Wrong shape for the client.** The client wants `patientName` and `hospitalName`, not nested `policy.patient.name` objects or foreign key ids. DTOs can flatten, combine and format.

| Problem | Entity in API | DTO |
| --- | --- | --- |
| Over-posting | Client can set `Status` | Only allowed fields exist |
| Data leakage | Every column exposed | Explicit fields |
| Cycles | Navigation loops | Flat or tree-shaped |
| Coupling | Schema change = breaking change | Contract independent of schema |
| Payload size | All columns + loaded navigations | Just what is needed |
| Documentation | OpenAPI shows internal model | OpenAPI shows the real contract |

## 2. Request vs Response DTOs

Use **separate** types per direction and per operation. A single "ClaimDto" reused for create, update and read inevitably has fields that are ignored or dangerous in some operations.

```csharp
// Dtos/ClaimDtos.cs
namespace ClaimsApi.Dtos;

// Response: what clients read
public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                       DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);

// Requests: what clients may send for each operation
public record CreateClaimRequest(int PolicyId, int HospitalId, DateOnly ClaimDate, decimal Amount);
public record UpdateClaimRequest(int HospitalId, DateOnly ClaimDate, decimal Amount);
public record ApproveClaimRequest(decimal ApprovedAmount);
```

| | Request DTO | Response DTO |
| --- | --- | --- |
| Naming | `CreateClaimRequest`, `UpdateClaimRequest` (or `...Command`) | `ClaimDto`, `ClaimSummaryDto`, `ClaimDetailDto` |
| Contains ids | Only foreign keys the client chooses (`PolicyId`) | The resource id + display data |
| Server-controlled fields (`ClaimId`, `Status`) | Never | Yes |
| Validation attributes / validators | Yes | No |
| Shape | What the operation needs | What the client displays |

**Several response shapes are normal:**

```csharp
public record ClaimSummaryDto(int ClaimId, string PatientName, decimal Amount, string Status);  // lists
public record ClaimDetailDto(int ClaimId, PolicyInfo Policy, HospitalInfo Hospital,
                             DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status); // detail
public record PolicyInfo(int PolicyId, string PolicyNo, string PatientName, DateOnly StartDate, DateOnly EndDate);
public record HospitalInfo(int HospitalId, string Name, string City);
```

## 3. Records as DTOs

Records are a natural fit:

- **Concise**: one line for a positional record.
- **Immutable** by default (positional properties are `init`), so a DTO cannot be changed after creation.
- **Value equality**: two DTOs with the same data are equal, handy in tests (`Assert.Equal(expected, actual)`).
- **`with` expressions** for test data variations.
- System.Text.Json deserialises positional records through their constructor (parameter names match properties case-insensitively with web defaults).

```csharp
var dto = new ClaimDto(1001, "POL-1001", "Ravi Kumar", "City Care", new(2025, 5, 10), 45000, 40000, "Settled");
var changed = dto with { Status = "Approved" };
```

**Positional vs nominal records**

```csharp
// Positional: shortest; attributes need the property: target
public record CreateClaimRequest(
    [property: Range(1, int.MaxValue)] int PolicyId,
    int HospitalId,
    DateOnly ClaimDate,
    [property: Range(0.01, 10_000_000)] decimal Amount);

// Nominal with required/init: clearer with many optional fields or attributes
public record CreateClaimRequestV2
{
    public required int PolicyId { get; init; }
    public required int HospitalId { get; init; }
    public required DateOnly ClaimDate { get; init; }
    public required decimal Amount { get; init; }
    public string? Remarks { get; init; }
}
```

Data annotations on positional record parameters work with MVC validation in recent versions, but the `property:` target is the safest choice for other tools. See the validation page for FluentValidation and .NET 10 minimal API validation.

**JSON details for DTOs:** use `DateOnly` (serialises as `"2025-05-10"`), keep `decimal` for money, and expose enums as strings (`Status.ToString()` in mapping, or `JsonStringEnumConverter` globally if you put the enum in the DTO).

## 4. Manual Mapping with Extension Methods

The simplest, fastest and most explicit approach: plain C# in a static class.

```csharp
// Dtos/ClaimMappings.cs
using ClaimsApi.Models;

namespace ClaimsApi.Dtos;

public static class ClaimMappings
{
    // Entity -> response DTO (requires Policy, Policy.Patient and Hospital to be loaded)
    public static ClaimDto ToDto(this Claim c) => new(
        c.ClaimId,
        c.Policy?.PolicyNo ?? "",
        c.Policy?.Patient?.Name ?? "",
        c.Hospital?.Name ?? "",
        c.ClaimDate,
        c.Amount,
        c.ApprovedAmount,
        c.Status.ToString());

    // Request -> new entity (server sets status)
    public static Claim ToEntity(this CreateClaimRequest r) => new()
    {
        PolicyId = r.PolicyId,
        HospitalId = r.HospitalId,
        ClaimDate = r.ClaimDate,
        Amount = r.Amount,
        Status = ClaimStatus.Pending
    };

    // Request -> existing entity (update in place, keeps tracking)
    public static void ApplyTo(this UpdateClaimRequest r, Claim c)
    {
        c.HospitalId = r.HospitalId;
        c.ClaimDate = r.ClaimDate;
        c.Amount = r.Amount;
    }

    public static IEnumerable<ClaimDto> ToDtos(this IEnumerable<Claim> claims) => claims.Select(ToDto);
}
```

```csharp
// In ClaimService
var claim = req.ToEntity();
db.Claims.Add(claim);
await db.SaveChangesAsync(ct);

var tracked = await db.Claims.FindAsync([id], ct);
req.ApplyTo(tracked!);
await db.SaveChangesAsync(ct);
```

**Pros:** compile-time safety (a renamed property breaks the build, not production), no reflection, easy to debug and step through, no dependencies, no "magic". **Cons:** boilerplate for large models; you must remember to update the mapping when adding a property (unit tests help).

Note the `ToEntity` for create and `ApplyTo` for update: updating means changing a **tracked** entity, not creating a new one.

## 5. Projection Mapping in EF Queries

Mapping an already-loaded entity (`ToDto()` after `Include`) loads every column of every included table. Mapping **inside** the query lets EF fetch only the DTO's columns.

```csharp
// Reusable expression: translatable by EF
public static class ClaimProjections
{
    public static readonly Expression<Func<Claim, ClaimDto>> ToDto = c => new ClaimDto(
        c.ClaimId,
        c.Policy!.PolicyNo,
        c.Policy.Patient!.Name,
        c.Hospital!.Name,
        c.ClaimDate,
        c.Amount,
        c.ApprovedAmount,
        c.Status.ToString());
}

// Usage
var list = await db.Claims.OrderBy(c => c.ClaimId).Select(ClaimProjections.ToDto).ToListAsync(ct);
var one  = await db.Claims.Where(c => c.ClaimId == id).Select(ClaimProjections.ToDto).FirstOrDefaultAsync(ct);
```

**Why not `Select(c => c.ToDto())`?** EF cannot see inside a compiled method. Called in the final projection, EF falls back to client evaluation: it may fetch entity columns but navigations are not loaded, so `PolicyNo` would be empty. An `Expression<Func<...>>` is translated to SQL.

| | Load + `ToDto()` | `Select(expression)` |
| --- | --- | --- |
| SQL columns | All columns of claim + included tables | Only the DTO's columns |
| Needs `Include` | Yes | No (EF adds JOINs) |
| Tracking | Tracked unless `AsNoTracking` | Never tracked |
| Use for | Write flows that already loaded the entity | All read endpoints |

## 6. Mapping Libraries

### 6.1 Mapster

Free (MIT), convention-based, fast (can generate code), supports EF projection.

```bash
dotnet add package Mapster
```

```csharp
using Mapster;

// Configuration for non-matching names (flattening by convention handles PolicyPolicyNo-style names)
TypeAdapterConfig<Claim, ClaimDto>.NewConfig()
    .Map(d => d.PolicyNo,     s => s.Policy!.PolicyNo)
    .Map(d => d.PatientName,  s => s.Policy!.Patient!.Name)
    .Map(d => d.HospitalName, s => s.Hospital!.Name)
    .Map(d => d.Status,       s => s.Status.ToString());

TypeAdapterConfig<CreateClaimRequest, Claim>.NewConfig()
    .Map(d => d.Status, _ => ClaimStatus.Pending)
    .Ignore(d => d.ClaimId);

// Usage
ClaimDto dto = claim.Adapt<ClaimDto>();
Claim entity = request.Adapt<Claim>();
request.Adapt(existingClaim);                                     // update in place

// EF projection
var list = await db.Claims.ProjectToType<ClaimDto>().ToListAsync(ct);
```

Register with DI if you prefer injection: `builder.Services.AddMapster();` with `IMapper` from the `Mapster.DependencyInjection` package.

### 6.2 AutoMapper

The best-known library; profile-based configuration.

```bash
dotnet add package AutoMapper
```

```csharp
using AutoMapper;

public class ClaimProfile : Profile
{
    public ClaimProfile()
    {
        CreateMap<Claim, ClaimDto>()
            .ForMember(d => d.PolicyNo,     o => o.MapFrom(s => s.Policy!.PolicyNo))
            .ForMember(d => d.PatientName,  o => o.MapFrom(s => s.Policy!.Patient!.Name))
            .ForMember(d => d.HospitalName, o => o.MapFrom(s => s.Hospital!.Name))
            .ForMember(d => d.Status,       o => o.MapFrom(s => s.Status.ToString()));

        CreateMap<CreateClaimRequest, Claim>()
            .ForMember(d => d.ClaimId, o => o.Ignore())
            .ForMember(d => d.Status,  o => o.MapFrom(_ => ClaimStatus.Pending));
    }
}

// Registration (recent versions; older ones used AddAutoMapper(typeof(Program)))
builder.Services.AddAutoMapper(cfg => cfg.AddProfile<ClaimProfile>());

// Usage
public class ClaimService(ClaimsDbContext db, IMapper mapper) : IClaimService
{
    public async Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default) =>
        await db.Claims.Where(c => c.ClaimId == id)
                       .ProjectTo<ClaimDto>(mapper.ConfigurationProvider)   // EF projection
                       .FirstOrDefaultAsync(ct);
}

// Catch missing mappings in a unit test
new MapperConfiguration(cfg => cfg.AddProfile<ClaimProfile>()).AssertConfigurationIsValid();
```

**Licence change (2025):** in 2025 AutoMapper's author announced a move to a commercial licensing model for new versions (alongside MediatR), with a free tier for some users such as smaller companies, non-profits and open-source projects. Older versions released under the MIT licence remain usable under that licence. The exact terms (revenue thresholds, version boundaries) should be checked on the official AutoMapper site before adopting or upgrading it in a commercial project. This change pushed many teams towards manual mapping, Mapster or Mapperly.

### 6.3 Mapperly (source generator)

Free (Apache 2.0). Generates plain mapping code at compile time: no reflection, AOT-friendly, and you can read the generated code.

```csharp
using Riok.Mapperly.Abstractions;

[Mapper]
public static partial class ClaimMapper
{
    [MapProperty(nameof(@Claim.Policy.PolicyNo), nameof(ClaimDto.PolicyNo))]
    [MapProperty(nameof(@Claim.Policy.Patient.Name), nameof(ClaimDto.PatientName))]
    [MapProperty(nameof(@Claim.Hospital.Name), nameof(ClaimDto.HospitalName))]
    public static partial ClaimDto ToDto(this Claim claim);

    public static partial IQueryable<ClaimDto> ProjectToDto(this IQueryable<Claim> q);   // EF projection
}
```

(Attribute syntax for nested paths varies between Mapperly versions; check the docs.)

## 7. Mapping Nested Data

Two choices: **flatten** (simple lists, tables) or **nest** (detail views, rich clients).

```csharp
// Flattened: ClaimDto (patientName, hospitalName at the top level) - used by ClaimsApi lists

// Nested detail DTO, projected in one query
public static readonly Expression<Func<Claim, ClaimDetailDto>> ToDetail = c => new ClaimDetailDto(
    c.ClaimId,
    new PolicyInfo(c.PolicyId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Policy.StartDate, c.Policy.EndDate),
    new HospitalInfo(c.HospitalId, c.Hospital!.Name, c.Hospital.City),
    c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString());
```

```http
GET /api/claims/1001?view=detail

200 OK
{
  "claimId": 1001,
  "policy":   { "policyId": 1, "policyNo": "POL-1001", "patientName": "Ravi Kumar",
                "startDate": "2025-04-01", "endDate": "2026-03-31" },
  "hospital": { "hospitalId": 1, "name": "City Care", "city": "Pune" },
  "claimDate": "2025-05-10", "amount": 45000, "approvedAmount": 40000, "status": "Settled"
}
```

**Collections inside a DTO:**

```csharp
public record PolicyWithClaimsDto(string PolicyNo, string PatientName, List<ClaimSummaryDto> Claims);

var dto = await db.Policies
    .Where(p => p.PolicyId == 1)
    .Select(p => new PolicyWithClaimsDto(
        p.PolicyNo,
        p.Patient!.Name,
        p.Claims.OrderBy(c => c.ClaimDate)
                .Select(c => new ClaimSummaryDto(c.ClaimId, p.Patient.Name, c.Amount, c.Status.ToString()))
                .ToList()))
    .FirstOrDefaultAsync(ct);
```

Rules: never put entities inside DTOs (`List<Claim>` in a DTO re-introduces every problem from section 1); keep depth shallow; return child collections via separate endpoints (`GET /api/policies/{policyId}/claims`) when they can be large or need paging.

## 8. Comparison

| | Manual (extension methods / expressions) | Mapster | AutoMapper | Mapperly |
| --- | --- | --- | --- | --- |
| Approach | Hand-written C# | Convention + config, runtime or codegen | Convention + profiles, runtime (reflection/expression compilation) | Source generator |
| Compile-time safety | Full | Partial (codegen mode better) | No (use `AssertConfigurationIsValid` in tests) | Full (warnings for unmapped members) |
| Performance | Best | Very good | Good | Best (same as manual) |
| EF projection | `Expression<Func<>>` | `ProjectToType<T>()` | `ProjectTo<T>()` | `IQueryable` partial methods |
| Debuggability | Step through | Harder | Harder ("magic") | Read generated code |
| Boilerplate | Most | Little | Little | Little |
| Licence | n/a | MIT | Commercial for new versions since 2025 (free tiers exist; check terms) | Apache 2.0 |
| AOT-friendly | Yes | With codegen | Limited | Yes |
| Best for | Small/medium APIs, teams wanting clarity | Teams wanting conventions, free | Existing codebases already using it | New projects wanting conventions without runtime cost |

**Practical recommendation:** start with manual mapping and projection expressions. ClaimsApi has a handful of DTOs, and explicit code is easiest to review. Introduce a source generator (Mapperly) if mapping boilerplate grows. Use a runtime mapper only if the team already relies on it.

**Common mapping pitfalls**

- Forgetting a new property: manual mapping silently omits it (add a test); convention mappers silently map the wrong thing when names collide.
- Mapping request DTOs onto entities with a convention mapper re-introduces over-posting if the DTO gains a field like `Status`.
- Hiding business logic in mapping config (computed approvals, defaults). Keep rules in services.
- `Select(c => c.ToDto())` in EF queries: navigations not loaded, values empty.

## 9. Where Mapping Lives in the Architecture

```mermaid
flowchart LR
    Client(["Client"]) -->|"CreateClaimRequest (JSON)"| C["Controller / Endpoint"]
    C -->|request DTO| S["ClaimService"]
    S -->|"ToEntity() / ApplyTo()"| E["Claim entity"]
    E --> DB[("ClaimsDbContext / SQL Server")]
    DB -->|"Select(ClaimProjections.ToDto)"| S
    S -->|ClaimDto| C
    C -->|"ClaimDto (JSON)"| Client
```

| Layer | Knows about | Mapping responsibility |
| --- | --- | --- |
| Controller / endpoint | DTOs only | None; passes request DTOs in and returns response DTOs |
| Service | DTOs + entities | Request → entity, entity/query → response DTO |
| Data (`DbContext`) | Entities only | None |

In ClaimsApi the service accepts and returns DTOs, so controllers never see entities. In larger Clean Architecture solutions, the Application layer owns DTOs and mapping, the Domain layer owns entities, and the API layer may have its own request/response contracts mapped to application commands. Whatever the layering, mapping code sits next to the DTOs (`Dtos/ClaimMappings.cs`) or in the service, never inside entities (entities should not depend on API contracts).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Never expose entities: over-posting, leaked fields, serialization cycles, schema coupling, wrong shape.
- Separate request DTOs per operation (`CreateClaimRequest`, `UpdateClaimRequest`) from response DTOs (`ClaimDto`).
- Server-controlled fields (`ClaimId`, `Status`, `ApprovedAmount`) never appear in create/update requests.
- Records make concise, immutable DTOs with value equality.
- Manual mapping: `ToDto()`, `ToEntity()`, `ApplyTo()` extension methods; explicit and compile-time safe.
- For reads, project inside the EF query with an `Expression<Func<Entity, Dto>>`; `Select(c => c.ToDto())` does not translate.
- Mapster (MIT), Mapperly (source generator) and AutoMapper (commercial licence for new versions since 2025, with free tiers; check terms) reduce boilerplate at some cost in transparency.
- Mapping lives in the service/application layer, beside the DTOs; controllers see only DTOs.

**Cheat sheet**

```csharp
public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                       DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);
public record CreateClaimRequest(int PolicyId, int HospitalId, DateOnly ClaimDate, decimal Amount);

public static class ClaimMappings
{
    public static ClaimDto ToDto(this Claim c) => new(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
        c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString());
    public static Claim ToEntity(this CreateClaimRequest r) => new()
        { PolicyId = r.PolicyId, HospitalId = r.HospitalId, ClaimDate = r.ClaimDate, Amount = r.Amount, Status = ClaimStatus.Pending };
    public static void ApplyTo(this UpdateClaimRequest r, Claim c) { c.HospitalId = r.HospitalId; c.ClaimDate = r.ClaimDate; c.Amount = r.Amount; }
}

public static readonly Expression<Func<Claim, ClaimDto>> ToDtoExpr = c => new ClaimDto(/* ... */);
await db.Claims.Select(ToDtoExpr).ToListAsync(ct);

claim.Adapt<ClaimDto>();  db.Claims.ProjectToType<ClaimDto>();                 // Mapster
mapper.Map<ClaimDto>(claim); db.Claims.ProjectTo<ClaimDto>(mapper.ConfigurationProvider); // AutoMapper
```

**Checklist**

- [ ] Explain over-posting with a concrete `Status` example
- [ ] Design request and response DTOs for every claims operation
- [ ] Write `ToDto`, `ToEntity` and `ApplyTo` extension methods
- [ ] Write a reusable projection expression and use it in two queries
- [ ] Explain why `Select(c => c.ToDto())` returns empty related fields
- [ ] Build a nested `ClaimDetailDto` in a single projected query
- [ ] Configure the same mapping in Mapster or AutoMapper and compare
- [ ] State the 2025 AutoMapper licensing change accurately (and where to verify it)
- [ ] Place mapping code correctly in the architecture

**Interview questions (short answers)**

1. **What is a DTO?** A simple object that carries data across a boundary (here, the HTTP API) without behaviour or persistence concerns.
2. **Why not return EF entities from controllers?** Over-posting on input, leaking internal fields, serialization cycles, coupling the contract to the schema and oversized payloads.
3. **What is over-posting?** A client setting properties it should not (e.g. `Status`) because the model it binds to contains them.
4. **Why separate request and response DTOs?** Each operation accepts only what it allows and each response returns only what clients need; server-controlled fields never appear in requests.
5. **Why use records for DTOs?** Concise syntax, immutability and value equality; they serialise cleanly with System.Text.Json.
6. **Manual mapping vs a mapping library?** Manual is explicit, compile-time safe and fastest but verbose; libraries cut boilerplate but hide behaviour and move errors to runtime (except source generators).
7. **What is projection mapping?** Mapping inside the LINQ query (`Select`) so EF fetches only the DTO's columns in one SQL query.
8. **Why does `Select(c => c.ToDto())` misbehave?** EF cannot translate a compiled method; it evaluates it on the client without navigations loaded. Use an `Expression<Func<,>>`.
9. **How do you map an update request?** Load the tracked entity and copy allowed fields onto it (`ApplyTo`), then `SaveChangesAsync`.
10. **What changed with AutoMapper in 2025?** Its author announced commercial licensing for new versions, with free tiers for some users; older MIT versions remain available. Verify current terms before use.
11. **What is Mapperly?** A source-generator mapper that writes mapping code at compile time: no reflection, AOT-friendly.
12. **How do you catch missing AutoMapper mappings?** Call `AssertConfigurationIsValid()` in a unit test.
13. **Where should mapping code live?** In the service/application layer beside the DTOs, not in controllers or entities.
14. **Flatten or nest DTOs?** Flatten for lists and simple views; nest for detail views; never embed entities.
15. **Can mapping hide business logic?** It can, and should not: keep rules like default status or approval limits in services.
