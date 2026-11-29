# API Documentation (OpenAPI)

How ClaimsApi describes itself to humans and tools: what OpenAPI is, the built-in `Microsoft.AspNetCore.OpenApi` document generator (.NET 9+), adding Scalar or Swagger UI, XML comments, response metadata, transformers (JWT security scheme), multiple documents, client generation, and how it compares to Swashbuckle.

## 1. What OpenAPI Is

**OpenAPI** (formerly the Swagger specification) is a language-neutral JSON/YAML description of an HTTP API: paths, operations, parameters, request bodies, responses, schemas and security schemes.

```json
{
  "openapi": "3.1.1",
  "info": { "title": "ClaimsApi | v1", "version": "1.0.0" },
  "paths": {
    "/api/claims/{id}": {
      "get": {
        "tags": [ "Claims" ],
        "summary": "Get a claim by id",
        "parameters": [ { "name": "id", "in": "path", "required": true, "schema": { "type": "integer", "format": "int32" } } ],
        "responses": {
          "200": { "description": "OK", "content": { "application/json": { "schema": { "$ref": "#/components/schemas/ClaimDto" } } } },
          "404": { "description": "Not Found", "content": { "application/problem+json": { "schema": { "$ref": "#/components/schemas/ProblemDetails" } } } }
        }
      }
    }
  },
  "components": { "schemas": { "ClaimDto": { "type": "object", "properties": { "claimId": { "type": "integer" } } } } }
}
```

What it gives you:

| Use | Example |
| --- | --- |
| Interactive docs | Scalar, Swagger UI, Redoc |
| Client generation | Typed C#/TypeScript clients via NSwag, Kiota, openapi-generator |
| Contract testing / linting | Spectral rules, breaking-change detection in CI |
| API gateways and portals | Azure API Management import, Postman/Bruno import |
| Mock servers | Prism |

**Terms:** *Swagger* is the old name of the spec and still the name of SmartBear's tools (Swagger UI, Swagger Editor). *Swashbuckle* is a third-party .NET library that generates OpenAPI documents and hosts Swagger UI.

## 2. Built-in OpenAPI in ASP.NET Core (.NET 9+)

Since .NET 9, ASP.NET Core generates OpenAPI documents itself through the `Microsoft.AspNetCore.OpenApi` package, and the `webapi` template **no longer includes Swashbuckle or Swagger UI**. A new project already has this:

```xml
<!-- ClaimsApi.csproj -->
<ItemGroup>
  <PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="10.0.0" />
</ItemGroup>
```

```csharp
// Program.cs
builder.Services.AddControllers();
builder.Services.AddOpenApi();            // registers the "v1" document

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();                     // serves /openapi/v1.json
}

app.MapControllers();
app.Run();
```

```http
GET /openapi/v1.json

HTTP/1.1 200 OK
Content-Type: application/json;charset=utf-8

{ "openapi": "3.1.1", "info": { "title": "ClaimsApi | v1", "version": "1.0.0" }, "paths": { ... } }
```

Facts worth knowing:

- Works with **both** controllers and minimal APIs; it reads the same endpoint metadata (`ApiExplorer`).
- The document is generated at runtime on first request and cached. It can also be generated **at build time** with the `Microsoft.Extensions.ApiDescription.Server` package (writes the JSON to the project/output folder), useful for CI linting and client generation.
- **.NET 10** generates **OpenAPI 3.1** by default (.NET 9 produced 3.0), supports YAML output (`app.MapOpenApi("/openapi/{documentName}.yaml")`), and moved to Microsoft.OpenApi 2.x, which changed some transformer APIs. Set `options.OpenApiVersion` to go back to 3.0 if a tool needs it.
- Supports native AOT and trimming.
- Serving the document is often limited to Development. If you expose it in production, consider authorization: `app.MapOpenApi().RequireAuthorization("…")`.

Configure document info:

```csharp
builder.Services.AddOpenApi("v1", options =>
{
    options.AddDocumentTransformer((document, context, ct) =>
    {
        document.Info.Title = "ClaimsApi";
        document.Info.Version = "v1";
        document.Info.Description = "Health insurance claims: create, review, approve and settle claims.";
        return Task.CompletedTask;
    });
});
```

## 3. Adding a UI: Scalar or Swagger UI

The built-in package produces only the **document**. Add a UI that reads `/openapi/v1.json`.

### Scalar

```bash
dotnet add package Scalar.AspNetCore
```

```csharp
using Scalar.AspNetCore;

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference();          // UI at /scalar (or /scalar/v1)
}
```

Options (method names can vary slightly between Scalar versions):

```csharp
app.MapScalarApiReference(options => options
    .WithTitle("ClaimsApi")
    .WithTheme(ScalarTheme.Purple)
    .WithDefaultHttpClient(ScalarTarget.CSharp, ScalarClient.HttpClient));
```

Scalar offers a modern UI, a "try it" client, and generated code snippets for many languages.

### Swagger UI (Swashbuckle UI package only)

You can keep the familiar Swagger UI without Swashbuckle's generator: install only the UI package and point it at the built-in document.

```bash
dotnet add package Swashbuckle.AspNetCore.SwaggerUI
```

```csharp
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.UseSwaggerUI(options =>
    {
        options.SwaggerEndpoint("/openapi/v1.json", "ClaimsApi v1");
        options.RoutePrefix = "swagger";  // UI at /swagger
    });
}
```

To open the UI on F5, set `"launchUrl": "scalar"` (or `"swagger"`) in `Properties/launchSettings.json`.

## 4. XML Comments

XML doc comments become `summary`, `description` and parameter descriptions.

```xml
<!-- ClaimsApi.csproj -->
<PropertyGroup>
  <GenerateDocumentationFile>true</GenerateDocumentationFile>
  <NoWarn>$(NoWarn);1591</NoWarn>   <!-- don't warn for every undocumented public member -->
</PropertyGroup>
```

```csharp
/// <summary>Claims raised against insurance policies.</summary>
[ApiController]
[Route("api/claims")]
[Tags("Claims")]
public class ClaimsController(IClaimService service) : ControllerBase
{
    /// <summary>Get a claim by id.</summary>
    /// <remarks>Returns the claim with policy, patient and hospital names.</remarks>
    /// <param name="id">The claim id, e.g. 1001.</param>
    /// <response code="200">The claim.</response>
    /// <response code="404">No claim with that id.</response>
    [HttpGet("{id:int}")]
    [ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct) =>
        await service.GetByIdAsync(id, ct) is { } dto ? dto : NotFound();
}

/// <summary>Request to raise a new claim.</summary>
/// <param name="PolicyId">Policy the claim is raised against.</param>
/// <param name="Amount">Claimed amount in INR; must be greater than 0.</param>
public record CreateClaimRequest(int PolicyId, int HospitalId, DateOnly ClaimDate, decimal Amount);
```

In **.NET 10**, the built-in generator reads XML comments through a source generator when `GenerateDocumentationFile` is on (no extra code). In .NET 9 it did not, so you needed attributes or a transformer; Swashbuckle uses `options.IncludeXmlComments(path)`.

## 5. Describing Responses

Without metadata, the generator only knows what it can infer, often just "200 OK". Describe every status the endpoint can return.

### Controllers

```csharp
[HttpPost]
[ProducesResponseType<ClaimDto>(StatusCodes.Status201Created)]
[ProducesResponseType<ValidationProblemDetails>(StatusCodes.Status400BadRequest)]
[ProducesResponseType<ProblemDetails>(StatusCodes.Status422UnprocessableEntity)]
[Consumes("application/json")]
public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest request, CancellationToken ct) { ... }
```

- `ActionResult<ClaimDto>` lets the generator infer the 200 schema.
- Generic `[ProducesResponseType<T>]` is available in recent versions (.NET 8+); older code uses `[ProducesResponseType(typeof(ClaimDto), 201)]`.
- `[ProducesDefaultResponseType]` documents an "error" default.
- **API conventions** (`[ApiConventionType(typeof(DefaultApiConventions))]`) apply common response sets automatically, and the API analyzers (`IncludeOpenAPIAnalyzers`) warn about undocumented status codes.

### Minimal APIs

```csharp
group.MapGet("/{id:int}", async Task<Results<Ok<ClaimDto>, NotFound>> (int id, IClaimService service, CancellationToken ct) =>
        await service.GetByIdAsync(id, ct) is { } dto ? TypedResults.Ok(dto) : TypedResults.NotFound())
    .WithName("GetClaimById")
    .WithSummary("Get a claim by id")
    .WithDescription("Returns the claim with policy, patient and hospital names.");

group.MapPost("/", CreateClaim)
    .Produces<ClaimDto>(StatusCodes.Status201Created)
    .ProducesValidationProblem()
    .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
    .Accepts<CreateClaimRequest>("application/json");
```

**`TypedResults` inference:** when a handler returns `Results<Ok<ClaimDto>, NotFound>` (or a single `Ok<ClaimDto>`), the response types and status codes are part of the **signature**, so OpenAPI documents them with no extra calls. `Results.Ok(...)` returns plain `IResult`, which carries no type information. Prefer `TypedResults` for documentation and unit testing.

## 6. Summaries, Descriptions, Tags and Names

| Metadata | Controllers | Minimal APIs |
| --- | --- | --- |
| Summary | `/// <summary>` (.NET 10) or `[EndpointSummary("...")]` | `.WithSummary("...")` |
| Description | `/// <remarks>` or `[EndpointDescription("...")]` | `.WithDescription("...")` |
| Tags (grouping) | `[Tags("Claims")]`; default = controller name | `.WithTags("Claims")`; on a group applies to all |
| OperationId | Route name `[HttpGet("{id:int}", Name = "GetClaimById")]` | `.WithName("GetClaimById")` |
| Hide endpoint | `[ApiExplorerSettings(IgnoreApi = true)]` or `[ExcludeFromDescription]` | `.ExcludeFromDescription()` |
| Parameter description | `/// <param>` or `[Description("...")]` | `[Description("...")]` on the parameter |
| Deprecation | `[Obsolete]` marks the operation deprecated | same |

```csharp
var claims = app.MapGroup("/api/claims").WithTags("Claims");
var hospitals = app.MapGroup("/api/hospitals").WithTags("Hospitals");
```

Good operation ids matter for **client generation**: they become method names (`GetClaimByIdAsync`).

Schema details come from your types: `[Required]`, `[Range]`, `[StringLength]`, `[RegularExpression]`, `[Description]` and `[DefaultValue]` are reflected in schemas; nullable reference types mark properties nullable; enums appear as strings if you configure `JsonStringEnumConverter`.

## 7. Document, Operation and Schema Transformers

Transformers modify the generated document. Three kinds:

| Kind | Interface / delegate | Runs | Use for |
| --- | --- | --- | --- |
| Document | `IOpenApiDocumentTransformer` | Once per document | Info, servers, security schemes |
| Operation | `IOpenApiOperationTransformer` | Per operation | Add headers, security requirements per endpoint |
| Schema | `IOpenApiSchemaTransformer` | Per schema | Examples, formats |

### Adding a JWT bearer security scheme

So the UI shows an "Authorize" box and sends the token (see the Authentication with JWT page). This version targets .NET 10 (Microsoft.OpenApi 2.x); in .NET 9 the types live in `Microsoft.OpenApi.Models` and use `OpenApiReference` instead of `OpenApiSecuritySchemeReference`.

```csharp
namespace ClaimsApi.OpenApi;

using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

public sealed class BearerSecuritySchemeTransformer(IAuthenticationSchemeProvider schemes)
    : IOpenApiDocumentTransformer
{
    public async Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var all = await schemes.GetAllSchemesAsync();
        if (!all.Any(s => s.Name == "Bearer"))
            return;

        document.Components ??= new OpenApiComponents();
        document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
        document.Components.SecuritySchemes["Bearer"] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT",
            In = ParameterLocation.Header,
            Description = "Paste a JWT access token."
        };

        // Apply to every operation (or do it per endpoint in an operation transformer)
        foreach (var operation in document.Paths.Values.SelectMany(p => p.Operations?.Values ?? []))
        {
            operation.Security ??= [];
            operation.Security.Add(new OpenApiSecurityRequirement
            {
                [new OpenApiSecuritySchemeReference("Bearer", document)] = []
            });
        }
    }
}

// Program.cs
builder.Services.AddOpenApi(o => o.AddDocumentTransformer<BearerSecuritySchemeTransformer>());
```

### An operation transformer: document a required header

```csharp
builder.Services.AddOpenApi(o => o.AddOperationTransformer((operation, context, ct) =>
{
    operation.Parameters ??= [];
    operation.Parameters.Add(new OpenApiParameter
    {
        Name = "X-Correlation-ID",
        In = ParameterLocation.Header,
        Required = false,
        Description = "Optional id to correlate logs across services."
    });
    return Task.CompletedTask;
}));
```

Treat the exact property/collection types in these snippets as version-dependent: Microsoft.OpenApi 2.x (used by .NET 10) changed several of them from .NET 9.

## 8. Multiple Documents (Versions)

Register one document per version or audience and decide which endpoints go where.

```csharp
builder.Services.AddOpenApi("v1");
builder.Services.AddOpenApi("v2");
builder.Services.AddOpenApi("internal", o =>
    o.ShouldInclude = description => description.GroupName == "internal");

// Endpoints declare their group
app.MapGroup("/api/v2/claims").WithGroupName("v2");     // minimal APIs
// [ApiExplorerSettings(GroupName = "v2")]                // controllers

app.MapOpenApi();   // /openapi/v1.json, /openapi/v2.json, /openapi/internal.json
app.MapScalarApiReference();   // Scalar can list multiple documents (see its options)
app.UseSwaggerUI(o =>
{
    o.SwaggerEndpoint("/openapi/v1.json", "v1");
    o.SwaggerEndpoint("/openapi/v2.json", "v2");
});
```

By default an endpoint is included in a document whose name matches its group name, or in every document if it has no group. With `Asp.Versioning.Mvc.ApiExplorer` / `Asp.Versioning.Http`, the version becomes the group name automatically (see the API Versioning page).

## 9. Generating Clients

Because the document is machine-readable, clients can be generated instead of hand-written.

| Tool | From | Output | Notes |
| --- | --- | --- | --- |
| **Kiota** (Microsoft) | `kiota generate -l CSharp -d openapi/v1.json -c ClaimsClient -n Claims.Client -o ./Client` | C#, TypeScript, Java, Go, Python... | Fluent request builders: `client.Api.Claims[1001].GetAsync()`. Used for Microsoft Graph SDKs |
| **NSwag** | `nswag openapi2csclient /input:v1.json /classname:ClaimsClient /namespace:Claims.Client /output:ClaimsClient.cs` | C# and TypeScript | Single-file classic clients; also MSBuild integration |
| **openapi-generator** | `openapi-generator-cli generate -i v1.json -g csharp` | Many languages | Java-based, very broad |
| Visual Studio "Connected Services" | Add > Service Reference > OpenAPI | NSwag-based | Regenerates on build |

Generating the document at build time (`Microsoft.Extensions.ApiDescription.Server`) and committing it lets CI fail on unintended breaking changes.

## 10. Swashbuckle vs Built-in

| | Built-in `Microsoft.AspNetCore.OpenApi` | Swashbuckle.AspNetCore |
| --- | --- | --- |
| Owner | Microsoft, ships with ASP.NET Core | Community |
| Default in template | Yes (.NET 9+) | No (was default up to .NET 8) |
| Document endpoint | `/openapi/{documentName}.json` | `/swagger/{documentName}/swagger.json` |
| UI | None; add Scalar or Swagger UI | Swagger UI included |
| OpenAPI version | 3.1 by default in .NET 10 (3.0 in .NET 9) | 3.0 (3.1 support in newer releases) |
| XML comments | Built in from .NET 10 | `IncludeXmlComments` |
| Customisation | Document/operation/schema transformers | Document/operation/schema filters (large ecosystem, e.g. Swashbuckle.AspNetCore.Filters) |
| Native AOT | Supported | Not supported |
| Build-time generation | `Microsoft.Extensions.ApiDescription.Server` | Swashbuckle CLI |
| Choose when | New projects, AOT, minimal dependencies | Existing projects relying on its filters/annotations |

Migrating an existing app isn't required: Swashbuckle still works on .NET 10. For new projects, use the built-in generator plus Scalar or the Swagger UI package.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- OpenAPI is a machine-readable description of an API used for docs, clients, testing and gateways.
- Since .NET 9, `AddOpenApi()` / `MapOpenApi()` generate the document at `/openapi/v1.json`; the template has no Swagger UI.
- .NET 10 defaults to OpenAPI 3.1, can serve YAML and reads XML comments.
- Add a UI separately: Scalar (`MapScalarApiReference`) or Swagger UI (`Swashbuckle.AspNetCore.SwaggerUI`).
- Document every status: `[ProducesResponseType]`, `.Produces<T>()`, or `TypedResults` with `Results<...>` return types.
- Use tags, summaries and operation ids; operation ids become generated method names.
- Transformers customise documents; use a document transformer to add the JWT bearer scheme.
- Multiple documents per version via group names.
- Generate clients with Kiota or NSwag instead of hand-writing them.
- Don't expose the document publicly in production unless intended.

**Cheat sheet**

```csharp
builder.Services.AddOpenApi(o => o.AddDocumentTransformer<BearerSecuritySchemeTransformer>());

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();                        // /openapi/v1.json
    app.MapScalarApiReference();             // /scalar
    app.UseSwaggerUI(o => o.SwaggerEndpoint("/openapi/v1.json", "v1"));   // /swagger
}

// Controllers
[ProducesResponseType<ClaimDto>(200)] [ProducesResponseType(404)] [Tags("Claims")] [EndpointSummary("Get a claim")]

// Minimal APIs
group.MapGet("/{id:int}", Handler).WithName("GetClaimById").WithSummary("Get a claim")
     .Produces<ClaimDto>().ProducesProblem(404).WithTags("Claims");
static async Task<Results<Ok<ClaimDto>, NotFound>> Handler(int id, IClaimService s, CancellationToken ct) => ...;

// csproj: <GenerateDocumentationFile>true</GenerateDocumentationFile>
// kiota generate -l CSharp -d openapi/v1.json -c ClaimsClient -o ./Client
```

**Checklist**

- [ ] Confirm `AddOpenApi`/`MapOpenApi` and open `/openapi/v1.json`
- [ ] Add Scalar and the Swagger UI package, both pointing at the built-in document
- [ ] Enable XML documentation and see summaries in the UI
- [ ] Document 200/201/400/404/422 responses for the claims endpoints
- [ ] Convert a minimal API handler to `Results<Ok<T>, NotFound>` and check the document
- [ ] Add tags and operation ids
- [ ] Add a JWT bearer security scheme with a document transformer and call a protected endpoint from the UI
- [ ] Create v1 and v2 documents
- [ ] Generate a C# client with Kiota or NSwag

**Interview questions (short answers)**

1. **What is OpenAPI?** A standard JSON/YAML format describing an HTTP API's endpoints, parameters, schemas, responses and security.
2. **Swagger vs OpenAPI?** OpenAPI is the specification (formerly called Swagger); Swagger now refers to SmartBear's tooling like Swagger UI.
3. **What replaced Swashbuckle in the .NET 9 template?** The built-in `Microsoft.AspNetCore.OpenApi` package with `AddOpenApi()` and `MapOpenApi()`.
4. **Where is the built-in document served?** `/openapi/{documentName}.json`, by default `/openapi/v1.json`.
5. **Does the built-in package include a UI?** No; add Scalar, Swagger UI (`Swashbuckle.AspNetCore.SwaggerUI`) or Redoc.
6. **How do you document response types in controllers?** `[ProducesResponseType]` attributes and `ActionResult<T>` return types.
7. **Why prefer `TypedResults` in minimal APIs?** The concrete result types (e.g. `Results<Ok<ClaimDto>, NotFound>`) are in the signature, so OpenAPI metadata is inferred and tests are easier.
8. **How do XML comments get into the document?** Enable `GenerateDocumentationFile`; .NET 10's generator reads them automatically, Swashbuckle needs `IncludeXmlComments`.
9. **What is a document transformer?** A hook that edits the generated OpenAPI document, e.g. to set info or add a security scheme.
10. **How do you show an Authorize button for JWT?** Add an HTTP bearer security scheme and security requirements via a transformer (or Swashbuckle filter).
11. **How do you publish documents per API version?** Register multiple documents (`AddOpenApi("v1")`, `AddOpenApi("v2")`) and assign endpoints group names.
12. **Why do operation ids matter?** They name generated client methods and must be unique and stable.
13. **Kiota vs NSwag?** Kiota (Microsoft) generates fluent request-builder clients in many languages; NSwag generates classic C#/TypeScript client classes and also hosts docs.
14. **Which OpenAPI version does .NET 10 emit?** 3.1 by default (configurable back to 3.0).
15. **Should the OpenAPI document be public in production?** Only if the API is public; otherwise restrict it to Development or require authorization.
