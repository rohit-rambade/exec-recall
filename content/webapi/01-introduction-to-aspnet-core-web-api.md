# Introduction to ASP.NET Core Web API

What a Web API is, the REST ideas behind it, where ASP.NET Core fits, and how to create, run and test your first endpoint. Every page in this section builds the same example, **ClaimsApi**, a health-insurance claims API on .NET 10 that reads the `TechNotesDb` database from the SQL section.

## 1. What Is a Web API?

A **Web API** is a program that exposes data and operations over HTTP so that *other programs* (not humans with browsers) can call it. The client sends an HTTP request, the API does some work (reads a database, applies business rules) and returns an HTTP response, usually JSON.

```mermaid
flowchart LR
    A[Angular / React SPA] -->|HTTP + JSON| API[ClaimsApi<br/>ASP.NET Core]
    B[Mobile app] -->|HTTP + JSON| API
    C[Another microservice] -->|HTTP + JSON| API
    API -->|EF Core / ADO.NET| DB[(SQL Server<br/>TechNotesDb)]
```

| Term | Meaning |
| --- | --- |
| **API** | Application Programming Interface: a contract one program offers another |
| **Web API / HTTP API** | An API whose contract is HTTP requests and responses |
| **REST API** | An HTTP API that follows REST constraints (resources, uniform interface, stateless) |
| **Endpoint** | One URL + HTTP method combination, e.g. `GET /api/claims/{id}` |
| **Client / consumer** | Whatever calls the API: SPA, mobile app, another service, Postman |
| **Payload** | The body of a request or response (JSON in this section) |

**Why build an API instead of an MVC website?** One back end serves many front ends (web, mobile, partners); the UI team and the API team can deploy independently; and machines can integrate with it.

**A complete exchange** (what this section is about):

```http
GET /api/claims/1001 HTTP/1.1
Host: localhost:5080
Accept: application/json

HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{"claimId":1001,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-05-10","amount":45000,"approvedAmount":40000,"status":"Settled"}
```

## 2. REST Principles

**REST** (Representational State Transfer) is an architectural style described by Roy Fielding in 2000. It is a set of constraints, not a protocol or a library. Most "REST APIs" in practice follow the core ideas below.

**1. Everything is a resource identified by a URL**

A resource is a thing (noun) the API manages: a claim, a policy, a hospital. Each has a stable URL.

```text
/api/claims              the collection of claims
/api/claims/1001         one claim
/api/policies/1/claims   the claims of policy 1
```

**2. Uniform interface**

Every resource is handled with the same small set of HTTP methods, and their meaning does not change between resources.

| Method | Meaning on `/api/claims` | Meaning on `/api/claims/1001` |
| --- | --- | --- |
| `GET` | List claims | Read claim 1001 |
| `POST` | Create a new claim | (not used) |
| `PUT` | (not used) | Replace claim 1001 |
| `PATCH` | (not used) | Partially update claim 1001 |
| `DELETE` | (not used) | Delete claim 1001 |

Other parts of the uniform interface: resources are manipulated through **representations** (the JSON of a claim, not the database row itself), messages are **self-descriptive** (`Content-Type`, status codes), and responses can include links to related resources (HATEOAS, rarely done fully in practice).

**3. Stateless**

Each request carries everything the server needs to process it (the URL, headers such as `Authorization`, the body). The server keeps **no client session** between requests. This is why APIs use tokens (JWT) instead of server-side sessions, and why any instance behind a load balancer can serve any request.

**4. Client-server, cacheable, layered**

- **Client-server:** UI and data storage are separated; they evolve independently.
- **Cacheable:** responses say whether they can be cached (`Cache-Control`, `ETag`).
- **Layered system:** the client cannot tell whether it talks to the API directly or through a gateway, load balancer or CDN.

**REST vs other styles**

| Style | Shape | Typical use |
| --- | --- | --- |
| REST over HTTP + JSON | Resources + HTTP verbs | Public and internal APIs, SPAs, mobile (this section) |
| gRPC | Strongly typed RPC over HTTP/2, Protobuf | Fast service-to-service calls |
| GraphQL | One endpoint, client chooses fields | Complex UIs that need flexible queries |
| SOAP / WCF | XML envelopes, WSDL | Legacy enterprise integrations |

## 3. ASP.NET Core vs the Old ASP.NET Web API

ASP.NET Core is Microsoft's cross-platform, open-source web framework. It replaced both ASP.NET MVC 5 and ASP.NET Web API 2 (which ran only on .NET Framework and Windows/IIS).

| Old ASP.NET Web API 2 (.NET Framework) | ASP.NET Core Web API (.NET 5+) |
| --- | --- |
| Windows only, hosted in IIS (System.Web) | Cross-platform: Windows, Linux, macOS, containers |
| Separate `ApiController` and MVC `Controller` base classes | Unified: `ControllerBase` (APIs) and `Controller` (views) |
| `Global.asax`, `WebApiConfig.cs`, `web.config` | One `Program.cs` with the minimal hosting model |
| DI needed a third-party container | Dependency injection built in |
| HTTP modules and handlers | Middleware pipeline |
| `IHttpActionResult` | `IActionResult`, `ActionResult<T>`, `IResult` |
| Newtonsoft.Json | System.Text.Json by default |
| Closed release cycle tied to Windows | Yearly releases every November, open source on GitHub |

The name dropped "Core" from the runtime (it is now just ".NET 5, 6, 7, 8, 9, 10") but kept it in **ASP.NET Core** and **EF Core**.

## 4. .NET Versions, LTS and STS

A new major .NET version ships **every November**. Even-numbered releases are **LTS** (Long Term Support, 3 years); odd-numbered releases are **STS** (Standard Term Support).

| Version | Released | Type | Notes for API developers |
| --- | --- | --- | --- |
| .NET 6 | Nov 2021 | LTS (ended Nov 2024) | Minimal hosting model and minimal APIs introduced |
| .NET 7 | Nov 2022 | STS (ended) | Route groups, endpoint filters, `TypedResults` |
| .NET 8 | Nov 2023 | LTS (until Nov 2026) | Keyed services, `IExceptionHandler`, Identity API endpoints, Native AOT for APIs |
| .NET 9 | Nov 2024 | STS | Built-in OpenAPI document generation; template drops Swashbuckle; `HybridCache` GA |
| .NET 10 | Nov 2025 | **LTS (until Nov 2028)** | Built-in minimal API validation, OpenAPI 3.1 by default; C# 14 |

STS support was extended from 18 to 24 months in 2025, so an STS release now ends at about the same time as the LTS before it. Check the official .NET support policy page for exact end dates.

**Which one at work?** New projects: the latest LTS (.NET 10). Upgrading: move LTS to LTS, and go to STS only if you need a feature and can upgrade again within its support window.

**C# versions go with .NET versions:** .NET 8 → C# 12, .NET 9 → C# 13, .NET 10 → C# 14.

## 5. Installing the .NET 10 SDK

The **SDK** contains the compiler, the `dotnet` CLI and templates. The **runtime** (ASP.NET Core Runtime) is all a server needs to run a published app.

```bash
# Windows (winget)
winget install Microsoft.DotNet.SDK.10

# macOS (Homebrew)
brew install --cask dotnet-sdk

# Ubuntu (Microsoft packages or the distro feed)
sudo apt-get update && sudo apt-get install -y dotnet-sdk-10.0

# Verify
dotnet --version          # 10.0.xxx
dotnet --list-sdks        # every installed SDK
dotnet --info             # SDK, runtimes, OS details
```

Development certificate for HTTPS on localhost (one-time per machine):

```bash
dotnet dev-certs https --trust
```

**Editors:** Visual Studio 2026 (or 2022 17.14+ for earlier .NET), VS Code with the C# Dev Kit extension, or JetBrains Rider. All examples here use the CLI so they work anywhere.

**Pinning the SDK:** a `global.json` in the repo root fixes the SDK version for everyone on the team.

```json
{ "sdk": { "version": "10.0.100", "rollForward": "latestFeature" } }
```

## 6. Creating the ClaimsApi Project

```bash
# Controller-based API (what this section uses)
dotnet new webapi -n ClaimsApi --use-controllers
cd ClaimsApi

# For comparison: minimal API (the template default since .NET 8)
dotnet new webapi -n ClaimsMinimal
```

| Option | Effect |
| --- | --- |
| `-n ClaimsApi` | Project name, folder name and root namespace |
| `--use-controllers` / `-controllers` | Generate a `Controllers/` folder with a sample controller instead of minimal API endpoints |
| `-f net10.0` | Target framework (default is the SDK's own) |
| `--no-https` | No HTTPS profile or redirection |
| `--auth Individual` | Add authentication scaffolding |
| `--no-openapi` | Do not add OpenAPI document generation |
| `-aot` / `--publish-native-aot` | Native AOT friendly template (minimal APIs only) |

**Minimal default vs controllers**

| `dotnet new webapi` (default) | `dotnet new webapi --use-controllers` |
| --- | --- |
| Endpoints defined in `Program.cs` with `app.MapGet(...)` | Endpoints in classes under `Controllers/` |
| Less ceremony, slightly faster, AOT friendly | Familiar structure, filters, model binding attributes, conventions |
| Good for small services and microservices | Good for large APIs and teams used to MVC |

Both are fully supported and can be mixed in one project. See the **Minimal APIs** page for the comparison in depth.

**Starting a solution** (recommended for real projects, so tests sit alongside):

```bash
mkdir ClaimsSolution && cd ClaimsSolution
dotnet new sln -n ClaimsSolution       # recent SDKs may create the newer .slnx format
dotnet new webapi -n ClaimsApi --use-controllers -o src/ClaimsApi
dotnet sln add src/ClaimsApi
```

## 7. The Generated Files

```text
ClaimsApi/
├── Controllers/
│   └── WeatherForecastController.cs   sample controller (delete it)
├── Properties/
│   └── launchSettings.json            dev profiles, ports, environment
├── appsettings.json                   configuration
├── appsettings.Development.json       overrides for Development
├── ClaimsApi.csproj                   project file: target framework, packages
├── ClaimsApi.http                     requests you can send from the editor
├── Program.cs                         startup: services + middleware pipeline
└── WeatherForecast.cs                 sample model (delete it)
```

The generated `Program.cs` (controllers template):

```csharp
var builder = WebApplication.CreateBuilder(args);

// Add services to the container.
builder.Services.AddControllers();
// Learn more about configuring OpenAPI at https://aka.ms/aspnet/openapi
builder.Services.AddOpenApi();

var app = builder.Build();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.UseHttpsRedirection();
app.UseAuthorization();
app.MapControllers();

app.Run();
```

Every line is explained on the **Project Structure & Program.cs** page. In short: register services, build the app, add middleware, map endpoints, run.

## 8. Running the API

```bash
dotnet run                          # build and run using the first launch profile ("http")
dotnet run --launch-profile https   # use the https profile
dotnet watch                        # run + Hot Reload: rebuilds/applies changes on save
dotnet build                        # compile only
```

Typical console output:

```text
info: Microsoft.Hosting.Lifetime[14]
      Now listening on: http://localhost:5080
info: Microsoft.Hosting.Lifetime[0]
      Application started. Press Ctrl+C to shut down.
info: Microsoft.Hosting.Lifetime[0]
      Hosting environment: Development
```

The port numbers are random per project and stored in `Properties/launchSettings.json`. This section uses `http://localhost:5080` and `https://localhost:7080` in examples.

**`dotnet watch` notes:** Hot Reload applies most method-body edits without restarting. "Rude edits" (changing a method signature, adding a class used by DI in some cases) trigger an automatic restart. Press `Ctrl+R` in the watch console to force a restart.

## 9. Your First Endpoint: GET /api/claims

Delete `WeatherForecast.cs` and `WeatherForecastController.cs`, then add a model, a DTO and a controller. Real data access comes later (EF Core page); for now an in-memory list holds part of the seed data.

```csharp
// Models/Claim.cs
namespace ClaimsApi.Models;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public int HospitalId { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public decimal? ApprovedAmount { get; set; }
    public ClaimStatus Status { get; set; }
}
```

```csharp
// Dtos/ClaimDto.cs
namespace ClaimsApi.Dtos;

public record ClaimDto(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                       DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);
```

```csharp
// Controllers/ClaimsController.cs
using ClaimsApi.Dtos;
using Microsoft.AspNetCore.Mvc;

namespace ClaimsApi.Controllers;

[ApiController]
[Route("api/[controller]")]          // [controller] = "Claims" -> /api/claims
public class ClaimsController : ControllerBase
{
    private static readonly List<ClaimDto> Claims =
    [
        new(1001, "POL-1001", "Ravi Kumar",  "City Care", new(2025, 5, 10),  45000, 40000, "Settled"),
        new(1002, "POL-1001", "Ravi Kumar",  "Lifeline",  new(2025, 9, 2),  120000, null,  "Pending"),
        new(1003, "POL-1002", "Sunita Shah", "Lifeline",  new(2025, 7, 15),  30000, 30000, "Approved"),
        new(1007, "POL-1004", "Kavya Nair",  "City Care", new(2025, 11, 5),  15000, null,  "Pending"),
    ];

    // GET /api/claims
    [HttpGet]
    public ActionResult<IEnumerable<ClaimDto>> GetAll() => Ok(Claims);

    // GET /api/claims/1001
    [HttpGet("{id:int}")]
    public ActionResult<ClaimDto> GetById(int id)
    {
        var claim = Claims.FirstOrDefault(c => c.ClaimId == id);
        return claim is null ? NotFound() : Ok(claim);
    }
}
```

What happens on `GET /api/claims/1001`:

1. Kestrel receives the request and runs it through the middleware pipeline.
2. Routing matches `api/claims/{id:int}` to `ClaimsController.GetById`.
3. Model binding converts `"1001"` from the route into `int id`.
4. The action returns `Ok(claim)`; the framework serialises it to camelCase JSON with status 200.

```http
GET http://localhost:5080/api/claims/9999

HTTP/1.1 404 Not Found
Content-Type: application/problem+json; charset=utf-8

{"type":"https://tools.ietf.org/html/rfc9110#section-15.5.5","title":"Not Found","status":404,"traceId":"00-4f1c...-00"}
```

`[ApiController]` turns a bare `NotFound()` into a **ProblemDetails** body automatically (see **Returning Responses & Status Codes**).

## 10. Testing the API

### The .http file

`ClaimsApi.http` is a plain-text file of requests. Visual Studio, VS Code (REST Client extension) and Rider show a "Send request" link above each request.

```http
@ClaimsApi_HostAddress = http://localhost:5080

GET {{ClaimsApi_HostAddress}}/api/claims
Accept: application/json

###

GET {{ClaimsApi_HostAddress}}/api/claims/1001
Accept: application/json

###

POST {{ClaimsApi_HostAddress}}/api/claims
Content-Type: application/json

{
  "policyId": 1,
  "hospitalId": 1,
  "claimDate": "2025-10-01",
  "amount": 18000
}
```

- `###` separates requests.
- `@name = value` defines variables; `{{name}}` uses them.
- Commit the file to the repo: it documents how to call the API and doubles as a quick smoke test.
- Environment-specific values can go in `http-client.env.json`.

### curl

```bash
curl http://localhost:5080/api/claims
curl -i http://localhost:5080/api/claims/1001          # -i shows status line and headers

curl -X POST http://localhost:5080/api/claims \
     -H "Content-Type: application/json" \
     -d '{"policyId":1,"hospitalId":1,"claimDate":"2025-10-01","amount":18000}'

curl -k https://localhost:7080/api/claims             # -k: skip cert check (dev only)
```

On Windows PowerShell, `curl` used to be an alias of `Invoke-WebRequest`; use `curl.exe` explicitly, or `Invoke-RestMethod http://localhost:5080/api/claims`.

### Postman (or Insomnia, Bruno)

GUI clients with collections, environments (`{{baseUrl}}`), auth helpers (Bearer token), test scripts and the ability to **import an OpenAPI document** to generate every request automatically.

### The built-in OpenAPI document (.NET 9+)

The template registers `AddOpenApi()` and, in Development, `MapOpenApi()`. Browse to:

```text
http://localhost:5080/openapi/v1.json
```

This is a machine-readable description of every endpoint, parameter and response (OpenAPI 3.1 by default in .NET 10). The template **no longer includes Swagger UI** (Swashbuckle was removed in .NET 9). To get an interactive page, add Scalar or Swagger UI:

```bash
dotnet add package Scalar.AspNetCore
```

```csharp
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference();      // UI at /scalar
}
```

Details are on the OpenAPI page later in this section.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A Web API exposes data and operations over HTTP for other programs; JSON is the usual format.
- REST: resources identified by URLs, a uniform interface (HTTP methods), stateless requests, cacheable responses, layered system.
- Stateless means no server session; each request carries its own auth (usually a bearer token).
- ASP.NET Core is cross-platform, has built-in DI and middleware, and uses `ControllerBase` for APIs.
- .NET 10 is the current LTS (Nov 2025, 3 years support); even versions are LTS, odd are STS.
- `dotnet new webapi` creates minimal APIs by default; add `--use-controllers` for controllers.
- `dotnet watch` gives Hot Reload; `dotnet run --launch-profile https` picks a profile.
- Since .NET 9 the template generates an OpenAPI document at `/openapi/v1.json` but no Swagger UI.
- Test with the `.http` file, curl, Postman, or a UI like Scalar.

**Cheat sheet**

```bash
dotnet --list-sdks                                   # installed SDKs
dotnet dev-certs https --trust                       # trust localhost HTTPS cert
dotnet new webapi -n ClaimsApi --use-controllers     # controllers API
dotnet new webapi -n ClaimsMinimal                   # minimal API (default)
dotnet run                                           # run (first profile)
dotnet run --launch-profile https                    # run with https profile
dotnet watch                                         # run with Hot Reload
curl -i http://localhost:5080/api/claims/1001        # quick test
# OpenAPI JSON (Development): http://localhost:5080/openapi/v1.json
```

**Checklist**

- [ ] Explain what a Web API is and who calls it
- [ ] List the REST constraints and explain statelessness
- [ ] Map GET/POST/PUT/PATCH/DELETE to operations on `/api/claims`
- [ ] Install the .NET 10 SDK and trust the dev certificate
- [ ] Create ClaimsApi with `--use-controllers` and explain each generated file
- [ ] Run with `dotnet run` and `dotnet watch`
- [ ] Write `GET /api/claims` and `GET /api/claims/{id:int}` returning 200/404
- [ ] Call the API from the `.http` file, curl and Postman
- [ ] Open `/openapi/v1.json` and add a UI (Scalar or Swagger UI)

**Interview questions (short answers)**

1. **What is a Web API?** A service that exposes operations and data over HTTP for other applications, usually returning JSON.
2. **What is REST?** An architectural style: resources identified by URLs, manipulated through a uniform interface of HTTP methods, with stateless, cacheable interactions.
3. **What does stateless mean in REST?** The server stores no client session between requests; every request carries all the information needed, including authentication.
4. **What is a resource?** A named thing the API manages (a claim, a policy), identified by a URL and exchanged as a representation such as JSON.
5. **REST vs SOAP?** REST uses plain HTTP verbs and usually JSON with no strict contract; SOAP uses XML envelopes, WSDL contracts and WS-* standards.
6. **What is HATEOAS?** Hypermedia as the engine of application state: responses include links to related actions and resources. Rarely implemented fully.
7. **ASP.NET Core vs ASP.NET Web API 2?** Core is cross-platform, open source, has built-in DI, middleware and a unified controller model; Web API 2 was Windows/.NET Framework only.
8. **What is LTS vs STS?** LTS releases (even numbers) get 3 years of support; STS releases (odd numbers) get a shorter window, now 24 months.
9. **Which .NET version would you choose for a new API today?** .NET 10, the current LTS.
10. **What does `--use-controllers` do?** Generates a controller-based project instead of the default minimal API template.
11. **`dotnet run` vs `dotnet watch`?** `run` builds and starts once; `watch` monitors files and applies changes with Hot Reload or restarts.
12. **How do you get Swagger UI in a .NET 9/10 project?** The template only generates the OpenAPI JSON (`AddOpenApi`/`MapOpenApi`); add Swashbuckle's Swagger UI or Scalar for a UI.
13. **What is the `.http` file for?** Sending test requests from the editor; it is committed with the code and documents example calls.
14. **What is Kestrel?** The cross-platform web server built into ASP.NET Core that actually listens for HTTP requests.
