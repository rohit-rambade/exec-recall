# API Versioning

Once other teams and apps depend on your API, you can't change its contract freely. This page covers why and when to version, breaking vs non-breaking changes, the four versioning strategies, the `Asp.Versioning` packages for controllers and minimal APIs, a v1 → v2 `ClaimDto` change in ClaimsApi, deprecation and sunset, OpenAPI documents per version, and a practical versioning policy.

## 1. Why Version an API

- Clients (the claims portal, a mobile app, partner hospital systems) are deployed on their own schedules. You can't force them all to upgrade the same day you deploy.
- A **breaking change** without a new version breaks those clients in production.
- Versioning lets v1 and v2 run side by side while clients migrate, and gives you a clear way to retire v1.

The aim is to **avoid breaking changes** most of the time, and version only when you must. Every live version is code you maintain, test and secure (OWASP API9: Improper Inventory Management).

## 2. Breaking vs Non-Breaking Changes

| Change | Breaking? | Notes |
| --- | --- | --- |
| Add a new endpoint | No | |
| Add an optional request field | No | Must have a sensible default |
| Add a field to a response | Usually no | Only if clients tolerate unknown fields (they should; System.Text.Json ignores them by default) |
| Add a new enum value to a response (`"UnderReview"` status) | **Often yes** | Clients with exhaustive switches or strict enum parsing break |
| Remove or rename a response field | **Yes** | `patientName` → `patient.name` |
| Change a field's type | **Yes** | `amount` number → `{ value, currency }` object |
| Make an optional request field required | **Yes** | |
| Add a new required request field | **Yes** | |
| Change URL/route or HTTP method | **Yes** | |
| Change status codes (200 → 201, 404 → 204) | **Yes** | Clients branch on status |
| Change validation to be stricter | **Yes** | Previously valid requests now fail |
| Change default sorting/paging | Possibly | If clients rely on order |
| Change authentication scheme or required scopes | **Yes** | |
| Change error format (to ProblemDetails) | **Yes** | |
| Fix a bug that clients relied on | Possibly | "Hyrum's law": every observable behaviour is depended on by someone |

## 3. Versioning Strategies

| Strategy | Example | Pros | Cons |
| --- | --- | --- | --- |
| **URL segment** | `GET /api/v1/claims/1001` | Most visible; easy to test in a browser; easy routing at gateways; caches see different URLs | URL "should" identify a resource, not a representation (purists); every route changes |
| **Query string** | `GET /api/claims/1001?api-version=1.0` | Default for Asp.Versioning; URLs stay stable; easy to default when missing | Easy to forget; some caches/proxies treat query strings inconsistently |
| **Header** | `GET /api/claims/1001` + `X-Api-Version: 2.0` (or `api-version`) | Clean URLs | Invisible in a browser and logs; harder to test; needs `Vary` for caching |
| **Media type** | `Accept: application/json;v=2.0` | Most "RESTful" (versions the representation) | Least discoverable; tooling support weaker |

Many public APIs (and most teams) use **URL segments**: simple, explicit and obvious in logs. Azure uses query string (`?api-version=2024-01-01`). Pick one and use it consistently. ClaimsApi uses the URL segment.

## 4. The `Asp.Versioning` Packages

The old `Microsoft.AspNetCore.Mvc.Versioning` package is replaced by the **Asp.Versioning** family (maintained by the .NET Foundation project):

| Package | For |
| --- | --- |
| `Asp.Versioning.Http` | Minimal APIs |
| `Asp.Versioning.Mvc` | Controllers (includes Http) |
| `Asp.Versioning.Mvc.ApiExplorer` | Groups endpoints by version for OpenAPI generation |

```bash
dotnet add package Asp.Versioning.Mvc
dotnet add package Asp.Versioning.Mvc.ApiExplorer
```

### Registration

```csharp
using Asp.Versioning;

builder.Services.AddApiVersioning(options =>
{
    options.DefaultApiVersion = new ApiVersion(1, 0);
    options.AssumeDefaultVersionWhenUnspecified = true;   // requests without a version get 1.0
    options.ReportApiVersions = true;                     // adds api-supported-versions / api-deprecated-versions headers
    options.ApiVersionReader = ApiVersionReader.Combine(
        new UrlSegmentApiVersionReader(),
        new HeaderApiVersionReader("X-Api-Version"),
        new QueryStringApiVersionReader("api-version"));
})
.AddMvc()                                                 // controllers support
.AddApiExplorer(options =>
{
    options.GroupNameFormat = "'v'VVV";                   // v1, v2, v1.1
    options.SubstituteApiVersionInUrl = true;             // replaces {version:apiVersion} in routes
});
```

`AssumeDefaultVersionWhenUnspecified` is convenient when adding versioning to an existing unversioned API, but with URL-segment versioning the version is part of the route, so it only helps for routes that also exist without the segment.

### Controllers

```csharp
namespace ClaimsApi.Controllers.V1;

[ApiController]
[ApiVersion(1.0)]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
        => await claims.GetByIdAsync(id, ct) is { } dto ? Ok(dto) : NotFound();
}
```

One controller serving two versions, with an action only in v2:

```csharp
[ApiController]
[ApiVersion(1.0)]
[ApiVersion(2.0)]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet]
    public async Task<IActionResult> GetAll(CancellationToken ct) => Ok(await claims.GetAllAsync(ct));

    [HttpGet("summary")]
    [MapToApiVersion(2.0)]                      // only /api/v2/claims/summary
    public IActionResult Summary() => Ok();
}
```

Other useful attributes and APIs:

- `[ApiVersionNeutral]` — endpoint answers any version (health, `/api/hospitals` if it never changes).
- `HttpContext.GetRequestedApiVersion()` — read the version in code.
- Separate namespaces/folders (`Controllers/V1`, `Controllers/V2`) keep versions apart; two controllers can share the name `ClaimsController` in different namespaces.

### Minimal APIs: version sets

```csharp
var versionSet = app.NewApiVersionSet()
    .HasApiVersion(new ApiVersion(1, 0))
    .HasApiVersion(new ApiVersion(2, 0))
    .ReportApiVersions()
    .Build();

var claims = app.MapGroup("/api/v{version:apiVersion}/claims")
    .WithApiVersionSet(versionSet);

claims.MapGet("/{id:int}", GetClaimV1).MapToApiVersion(1.0);
claims.MapGet("/{id:int}", GetClaimV2).MapToApiVersion(2.0);
claims.MapGet("/", GetAllClaims);                       // both versions

// Neutral endpoint
app.MapGet("/api/hospitals", GetHospitals).WithApiVersionSet(versionSet).IsApiVersionNeutral();
```

For minimal APIs only, register with `builder.Services.AddApiVersioning(...).AddApiExplorer(...)` (no `.AddMvc()`) using `Asp.Versioning.Http`.

### Reporting versions

With `ReportApiVersions = true`, every response tells clients what exists:

```http
GET /api/v1/claims/1001

HTTP/1.1 200 OK
api-supported-versions: 2.0
api-deprecated-versions: 1.0
Content-Type: application/json; charset=utf-8
```

Requesting an unknown version returns `400 Bad Request` with ProblemDetails (error code `UnsupportedApiVersion`) — the exact status for URL-segment routes can be 404 or 400 depending on configuration and version, so check yours.

## 5. Worked Example: v1 → v2 `ClaimDto`

**The change:** the portal needs the patient and hospital as objects (id + name) to build links, and wants `status` and an `approvedAmount` that is never null. Changing `patientName` (a string) to `patient` (an object) is breaking, so it goes in v2.

```csharp
namespace ClaimsApi.Dtos;

// v1 (unchanged, still served)
public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
    DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);
```

```csharp
namespace ClaimsApi.Dtos.V2;

public record PartyRef(int Id, string Name);

public record ClaimDtoV2(
    int ClaimId,
    string PolicyNo,
    PartyRef Patient,
    PartyRef Hospital,
    DateOnly ClaimDate,
    decimal Amount,
    decimal ApprovedAmount,        // 0 when not yet approved
    string Status,
    bool CanBeApproved);           // convenience for the UI
```

```csharp
namespace ClaimsApi.Controllers.V2;

[ApiController]
[ApiVersion(2.0)]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsController(ClaimsDbContext db) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDtoV2>> GetById(int id, CancellationToken ct)
    {
        var dto = await db.Claims.AsNoTracking()
            .Where(c => c.ClaimId == id)
            .Select(c => new ClaimDtoV2(
                c.ClaimId,
                c.Policy!.PolicyNo,
                new PartyRef(c.Policy.Patient!.PatientId, c.Policy.Patient.Name),
                new PartyRef(c.Hospital!.HospitalId, c.Hospital.Name),
                c.ClaimDate,
                c.Amount,
                c.ApprovedAmount ?? 0,
                c.Status.ToString(),
                c.Status == ClaimStatus.Pending))
            .FirstOrDefaultAsync(ct);

        return dto is null ? NotFound() : Ok(dto);
    }
}
```

```http
GET /api/v1/claims/1001

HTTP/1.1 200 OK
api-supported-versions: 1.0, 2.0

{"claimId":1001,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-05-10","amount":45000,"approvedAmount":40000,"status":"Settled"}
```

```http
GET /api/v2/claims/1001

HTTP/1.1 200 OK
api-supported-versions: 1.0, 2.0

{
  "claimId": 1001,
  "policyNo": "POL-1001",
  "patient": { "id": 101, "name": "Ravi Kumar" },
  "hospital": { "id": 1, "name": "City Care" },
  "claimDate": "2025-05-10",
  "amount": 45000,
  "approvedAmount": 40000,
  "status": "Settled",
  "canBeApproved": false
}
```

**Keep business logic shared.** Versions should differ only at the edge (routes, DTOs, mapping). Both controllers call the same `IClaimService` and the same database. Duplicating the service per version is a maintenance trap.

```mermaid
flowchart LR
    C1[V1 ClaimsController<br/>ClaimDto] --> S[IClaimService]
    C2[V2 ClaimsController<br/>ClaimDtoV2] --> S
    S --> D[(ClaimsDbContext / TechNotesDb)]
```

## 6. Deprecation and Sunset

Deprecating says "still works, but stop using it". Sunsetting says "it will stop working on this date".

```csharp
[ApiController]
[ApiVersion(1.0, Deprecated = true)]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsController : ControllerBase { /* v1 */ }
```

Minimal APIs: `.HasDeprecatedApiVersion(new ApiVersion(1, 0))` on the version set.

**Sunset policy** (Asp.Versioning 8+, adds `Sunset` and `Link` headers per RFC 8594):

```csharp
builder.Services.AddApiVersioning(options =>
{
    options.ReportApiVersions = true;
    options.Policies.Sunset(1.0)
        .Effective(new DateTimeOffset(2026, 12, 31, 0, 0, 0, TimeSpan.Zero))
        .Link("https://developer.claims.example/migrations/v1-to-v2")
            .Title("Migrating from v1 to v2")
            .Type("text/html");
});
```

```http
GET /api/v1/claims/1001

HTTP/1.1 200 OK
api-supported-versions: 2.0
api-deprecated-versions: 1.0
Sunset: Thu, 31 Dec 2026 00:00:00 GMT
Link: <https://developer.claims.example/migrations/v1-to-v2>; rel="sunset"; title="Migrating from v1 to v2"; type="text/html"
```

Newer versions of the library may also emit a `Deprecation` header (IETF RFC 9745); check your package version.

**A deprecation process**

1. Release v2 and document the migration.
2. Mark v1 `Deprecated = true`, announce a sunset date (e.g. 6–12 months for external clients).
3. Monitor v1 usage (log the requested version, dashboard per client).
4. Contact remaining clients near the date.
5. After sunset, return `410 Gone` (or remove routes) and delete the code.

## 7. OpenAPI Documents per Version

Each version gets its own OpenAPI document so clients see the right contract.

**Built-in OpenAPI (.NET 9+)** with `Microsoft.AspNetCore.OpenApi`:

```csharp
builder.Services.AddOpenApi("v1");
builder.Services.AddOpenApi("v2");

// ApiExplorer group names from AddApiExplorer ("'v'VVV") are "v1" and "v2",
// which the document names match, so each document includes its version's endpoints.

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();                    // /openapi/v1.json and /openapi/v2.json
    app.MapScalarApiReference();         // Scalar.AspNetCore package, optional UI
}
```

The built-in generator assigns endpoints to a document by their group name. Asp.Versioning's ApiExplorer sets the group name from the version, which is why the `GroupNameFormat` matters. If an endpoint shows in the wrong document, use `AddOpenApi("v1", o => o.ShouldInclude = d => d.GroupName == "v1")`.

You can also mark deprecated versions in the document title or description with a document transformer:

```csharp
builder.Services.AddOpenApi("v1", o => o.AddDocumentTransformer((doc, ctx, ct) =>
{
    doc.Info.Title = "ClaimsApi v1 (deprecated, sunset 2026-12-31)";
    return Task.CompletedTask;
}));
```

With Swashbuckle (still usable as a package), the usual approach is `IApiVersionDescriptionProvider` to add one `SwaggerDoc` per version, and Asp.Versioning publishes an `Asp.Versioning.OpenApi` integration for the built-in generator in recent versions. Check the current docs for the exact wiring.

## 8. Versioning Policy Recommendations

- **Don't version prematurely.** Start with `v1` in the URL so you have room, then evolve compatibly for as long as possible.
- **Additive changes don't need a new version.** Add fields and endpoints freely; make clients tolerant readers.
- **Use major versions only** (`v1`, `v2`) for breaking changes. Minor versions (`1.1`) rarely add value for clients.
- **Support at most two or three versions** at a time. Publish a support window (e.g. 12 months after the successor ships).
- **One strategy everywhere** — URL segment for ClaimsApi.
- **Version the whole API**, not individual endpoints, so clients reason about one number.
- **Keep the domain shared**; version DTOs, mapping and routes.
- **Communicate**: changelog, migration guides, deprecation headers, sunset dates, emails to registered client owners.
- **Measure** usage per version before removal.
- **Test every live version** in CI (contract tests).

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Version only for breaking changes: removing/renaming fields, changing types, routes, status codes, required inputs, or stricter validation.
- Strategies: URL segment (most common), query string (library default), header, media type.
- Use `Asp.Versioning.Mvc` for controllers and `Asp.Versioning.Http` for minimal APIs; `Microsoft.AspNetCore.Mvc.Versioning` is the legacy package.
- `[ApiVersion]` declares versions; `MapToApiVersion` narrows an action; version sets do the same for minimal APIs.
- `ReportApiVersions` adds `api-supported-versions` and `api-deprecated-versions` headers.
- Deprecate with `Deprecated = true`; announce sunset dates with sunset policies and the `Sunset` header.
- Generate one OpenAPI document per version.
- Keep business logic shared; versions differ only at the API edge.

**Cheat sheet**

```csharp
builder.Services.AddApiVersioning(o =>
{
    o.DefaultApiVersion = new ApiVersion(1, 0);
    o.AssumeDefaultVersionWhenUnspecified = true;
    o.ReportApiVersions = true;
    o.ApiVersionReader = new UrlSegmentApiVersionReader();
    o.Policies.Sunset(1.0).Effective(DateTimeOffset.Parse("2026-12-31")).Link("https://docs/migrate");
})
.AddMvc()
.AddApiExplorer(o => { o.GroupNameFormat = "'v'VVV"; o.SubstituteApiVersionInUrl = true; });

[ApiVersion(1.0, Deprecated = true)] [ApiVersion(2.0)]
[Route("api/v{version:apiVersion}/claims")]
[MapToApiVersion(2.0)]   [ApiVersionNeutral]

var vs = app.NewApiVersionSet().HasApiVersion(new(1, 0)).HasApiVersion(new(2, 0)).ReportApiVersions().Build();
app.MapGroup("/api/v{version:apiVersion}/claims").WithApiVersionSet(vs)
   .MapGet("/{id:int}", GetV2).MapToApiVersion(2.0);

builder.Services.AddOpenApi("v1"); builder.Services.AddOpenApi("v2"); app.MapOpenApi();
```

**Checklist**

- [ ] Classify a list of changes as breaking or non-breaking
- [ ] Compare URL, query string, header and media type versioning
- [ ] Install Asp.Versioning and configure default version, readers and reporting
- [ ] Version a controller and map an action to one version
- [ ] Version minimal API endpoints with a version set
- [ ] Introduce `ClaimDtoV2` without touching v1 clients
- [ ] Deprecate v1 and emit sunset headers
- [ ] Produce separate OpenAPI documents for v1 and v2
- [ ] Write a versioning and support policy for the team

**Interview questions (short answers)**

1. **Why version an API?** So you can make breaking changes without breaking existing clients, running old and new contracts side by side during migration.
2. **Give three breaking changes.** Removing or renaming a response field, changing a field's type, adding a required request field (also route, status code or auth changes).
3. **Is adding a response field breaking?** Usually not, provided clients ignore unknown fields.
4. **Which versioning strategy do you prefer and why?** URL segment: explicit, easy to test, visible in logs and easy to route at gateways; the trade-off is versions in URLs.
5. **What is the default version reader in Asp.Versioning?** A combination of the query string reader (`api-version`) and the URL segment reader; you can replace or combine readers with `ApiVersionReader.Combine`.
6. **What does `AssumeDefaultVersionWhenUnspecified` do?** Treats requests without a version as the default version, useful when adding versioning to an existing API.
7. **What does `ReportApiVersions` do?** Adds `api-supported-versions` and `api-deprecated-versions` response headers.
8. **What is `MapToApiVersion` for?** Restricting an action or endpoint to specific versions when its controller or version set declares several.
9. **How do you version minimal APIs?** Build a version set with `NewApiVersionSet()`, apply it with `WithApiVersionSet`, and use `MapToApiVersion` per endpoint.
10. **How do you deprecate a version?** Mark it `Deprecated = true`, announce a sunset date (`Sunset` header), monitor usage, then remove it.
11. **What does `[ApiVersionNeutral]` mean?** The endpoint serves all versions, e.g. health checks.
12. **How do you document multiple versions in OpenAPI?** One document per version (`AddOpenApi("v1")`, `AddOpenApi("v2")`), grouped by the ApiExplorer group name.
13. **Should each version have its own service layer?** No. Share the domain and services; version only DTOs, mapping and routes.
14. **How many versions should you support?** As few as possible, typically the current and the previous one, with a published support window.
