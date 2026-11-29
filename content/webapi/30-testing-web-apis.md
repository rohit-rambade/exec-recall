# Testing Web APIs

How to test ClaimsApi at every level: unit tests for `ClaimService` business rules with xUnit and a mocking library, testing controllers and minimal API handlers, integration tests with `WebApplicationFactory<Program>`, swapping the database (InMemory, SQLite, real SQL Server with Testcontainers), faking authentication, asserting ProblemDetails, assertion libraries, naming, running and coverage.

## 1. The Testing Pyramid

```text
          /\        End-to-end (few): real deployment, browser/UI or full system
         /  \
        /----\      Integration (some): real HTTP pipeline + real database
       /      \
      /--------\    Unit (many): one class, dependencies faked, milliseconds each
```

| Level | What it covers in ClaimsApi | Speed | Catches |
| --- | --- | --- | --- |
| Unit | `Claim.Approve`, `ClaimService` rules, validators | Milliseconds | Logic errors in rules |
| Integration | `POST /api/claims/1002/approve` through routing, auth, filters, EF Core, SQL Server | Tens of ms to seconds | Wiring, routing, serialisation, SQL translation, auth policies |
| End-to-end | Deployed API + real identity provider | Seconds to minutes | Configuration and environment problems |

For Web APIs many teams find an "honeycomb" works better than a strict pyramid: a solid layer of integration tests (they test what clients actually see) plus unit tests for rule-heavy code. Unit testing a controller that only forwards to a service adds little.

**Test projects**

```bash
dotnet new xunit -n ClaimsApi.UnitTests -o tests/ClaimsApi.UnitTests
dotnet new xunit -n ClaimsApi.IntegrationTests -o tests/ClaimsApi.IntegrationTests

dotnet add tests/ClaimsApi.UnitTests reference src/ClaimsApi
dotnet add tests/ClaimsApi.IntegrationTests reference src/ClaimsApi

dotnet add tests/ClaimsApi.UnitTests package NSubstitute
dotnet add tests/ClaimsApi.IntegrationTests package Microsoft.AspNetCore.Mvc.Testing
dotnet add tests/ClaimsApi.IntegrationTests package Microsoft.EntityFrameworkCore.Sqlite
dotnet add tests/ClaimsApi.IntegrationTests package Testcontainers.MsSql
```

xUnit, NUnit and MSTest all work. xUnit is the most common in ASP.NET Core projects; xUnit v3 is the current major version (packages `xunit.v3`), and the templates may still use v2 depending on your SDK.

## 2. Unit Testing Business Rules with xUnit

Rules from the shared project: only a `Pending` claim can be approved, and `ApprovedAmount` must be > 0 and ≤ `Amount`.

Assume `ClaimService` uses `ClaimsDbContext` (see the EF Core pages). For pure unit tests it is easiest to test rules that do not need the database, so the rule check is extracted into a small pure method or entity method:

```csharp
namespace ClaimsApi.Services;

public static class ClaimRules
{
    public static string? ValidateApproval(Claim claim, decimal approvedAmount) =>
        claim.Status != ClaimStatus.Pending ? $"Claim {claim.ClaimId} is {claim.Status}; only Pending claims can be approved."
        : approvedAmount <= 0             ? "ApprovedAmount must be greater than 0."
        : approvedAmount > claim.Amount   ? "ApprovedAmount cannot exceed Amount."
        : null;
}
```

```csharp
using ClaimsApi.Models;
using ClaimsApi.Services;

namespace ClaimsApi.UnitTests;

public class ClaimRulesTests
{
    private static Claim PendingClaim(decimal amount = 120_000) => new()
    {
        ClaimId = 1002, PolicyId = 1, HospitalId = 2,
        ClaimDate = new DateOnly(2025, 9, 2), Amount = amount, Status = ClaimStatus.Pending
    };

    [Fact]
    public void ValidateApproval_PendingClaimWithValidAmount_ReturnsNull()
    {
        var error = ClaimRules.ValidateApproval(PendingClaim(), 100_000);
        Assert.Null(error);
    }

    [Theory]
    [InlineData(ClaimStatus.Approved)]
    [InlineData(ClaimStatus.Rejected)]
    [InlineData(ClaimStatus.Settled)]
    public void ValidateApproval_NonPendingClaim_ReturnsError(ClaimStatus status)
    {
        var claim = PendingClaim();
        claim.Status = status;

        var error = ClaimRules.ValidateApproval(claim, 1_000);

        Assert.NotNull(error);
        Assert.Contains("only Pending", error);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(120_001)]
    public void ValidateApproval_AmountOutOfRange_ReturnsError(decimal approved)
    {
        Assert.NotNull(ClaimRules.ValidateApproval(PendingClaim(), approved));
    }

    [Fact]
    public void ValidateApproval_AmountEqualToClaimAmount_IsAllowed()
    {
        Assert.Null(ClaimRules.ValidateApproval(PendingClaim(120_000), 120_000));
    }
}
```

**xUnit essentials**

| Feature | Use |
| --- | --- |
| `[Fact]` | A test with no parameters |
| `[Theory]` + `[InlineData]` | Same test, several inputs (`[MemberData]`/`[ClassData]` for complex data) |
| Constructor / `IDisposable` / `IAsyncLifetime` | Per-test setup and teardown (a new class instance per test) |
| `IClassFixture<T>` | Share an expensive object across tests in one class |
| `ICollectionFixture<T>` + `[Collection]` | Share across classes (e.g. one database container) |
| `Assert.Equal`, `Assert.Throws<T>`, `Assert.ThrowsAsync<T>` | Assertions |

Boundary values matter: test exactly `Amount`, one above, zero and negative. Those are where rule bugs hide.

## 3. Mocking Dependencies (NSubstitute or Moq)

Mock what you do not own or what is slow/non-deterministic: the clock, email sender, external HTTP clients. Do not mock `DbContext` (use a real provider, section 6) and do not mock types you are testing.

Example: `ClaimService.CreateAsync` uses `IClock` to reject claims dated in the future and calls `INotificationService` after creating.

```csharp
public interface IClock { DateOnly Today { get; } }
public interface INotificationService { Task ClaimCreatedAsync(int claimId, CancellationToken ct); }
```

**NSubstitute**

```csharp
using NSubstitute;

[Fact]
public async Task CreateAsync_ValidRequest_SendsNotification()
{
    var clock = Substitute.For<IClock>();
    clock.Today.Returns(new DateOnly(2025, 11, 10));
    var notifier = Substitute.For<INotificationService>();

    await using var db = TestDb.CreateSqliteContext();   // helper from section 6
    var sut = new ClaimService(db, clock, notifier);

    var dto = await sut.CreateAsync(new CreateClaimRequest(4, 1, new DateOnly(2025, 11, 5), 15_000), default);

    await notifier.Received(1).ClaimCreatedAsync(dto.ClaimId, Arg.Any<CancellationToken>());
}
```

**Moq equivalent**

```csharp
var clock = new Mock<IClock>();
clock.Setup(c => c.Today).Returns(new DateOnly(2025, 11, 10));
var notifier = new Mock<INotificationService>();

var sut = new ClaimService(db, clock.Object, notifier.Object);
// ...
notifier.Verify(n => n.ClaimCreatedAsync(It.IsAny<int>(), It.IsAny<CancellationToken>()), Times.Once);
```

| | NSubstitute | Moq |
| --- | --- | --- |
| Syntax | `sub.Method().Returns(x)`, `sub.Received().Method()` | `mock.Setup(...).Returns(x)`, `mock.Verify(...)`, `.Object` |
| Feel | Terse, reads like normal calls | Explicit, very widely used |
| Note | | A 2023 version briefly shipped a controversial telemetry dependency (SponsorLink), later removed; some teams switched to NSubstitute then |

**Time:** instead of your own `IClock`, .NET 8+ has `TimeProvider` built in, and the `Microsoft.Extensions.TimeProvider.Testing` package provides `FakeTimeProvider` for tests.

## 4. Testing Controllers and Minimal API Handlers

**Controller unit test:** call the action method directly and check the `ActionResult`.

```csharp
[Fact]
public async Task GetById_UnknownId_ReturnsNotFound()
{
    var service = Substitute.For<IClaimService>();
    service.GetByIdAsync(9999, Arg.Any<CancellationToken>()).Returns((ClaimDto?)null);
    var controller = new ClaimsController(service);

    var result = await controller.GetById(9999, CancellationToken.None);

    Assert.IsType<NotFoundResult>(result.Result);
}

[Fact]
public async Task GetById_ExistingId_ReturnsOkWithDto()
{
    var dto = new ClaimDto(1001, "POL-1001", "Ravi Kumar", "City Care", new(2025, 5, 10), 45000, 40000, "Settled");
    var service = Substitute.For<IClaimService>();
    service.GetByIdAsync(1001, Arg.Any<CancellationToken>()).Returns(dto);

    var result = await new ClaimsController(service).GetById(1001, CancellationToken.None);

    var ok = Assert.IsType<OkObjectResult>(result.Result);
    Assert.Equal(dto, ok.Value);
}
```

**Minimal API handler:** write handlers as static methods returning `TypedResults` so they can be called and asserted on without HTTP.

```csharp
public static class ClaimEndpoints
{
    public static async Task<Results<Ok<ClaimDto>, NotFound>> GetById(
        int id, IClaimService service, CancellationToken ct) =>
        await service.GetByIdAsync(id, ct) is { } dto ? TypedResults.Ok(dto) : TypedResults.NotFound();
}

[Fact]
public async Task GetById_Handler_ReturnsNotFound()
{
    var service = Substitute.For<IClaimService>();

    var result = await ClaimEndpoints.GetById(9999, service, default);

    Assert.IsType<NotFound>(result.Result);
}
```

These tests do not exercise routing, model binding, filters, validation or auth. That is why integration tests matter more for APIs.

## 5. Integration Tests with WebApplicationFactory

`WebApplicationFactory<TEntryPoint>` (package `Microsoft.AspNetCore.Mvc.Testing`) boots the real app in memory with `TestServer` and gives you an `HttpClient`. No network port, no separate process.

**Make `Program` visible to the test project.** With top-level statements the compiler generates an `internal` `Program` class. Add at the bottom of `Program.cs`:

```csharp
public partial class Program { }
```

In .NET 10 the framework adds a source generator that does this for you; declaring it yourself is still harmless and works on earlier versions.

**Basic test**

```csharp
using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;

namespace ClaimsApi.IntegrationTests;

public class HospitalsApiTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task GetHospitals_ReturnsOkAndJson()
    {
        var client = factory.CreateClient();

        var response = await client.GetAsync("/api/hospitals");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("application/json", response.Content.Headers.ContentType?.MediaType);
    }
}
```

`CreateClient()` follows redirects and handles cookies; use `CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false })` to assert on redirects.

**Environment:** the factory runs the app in the `Development` environment by default. Use `builder.UseEnvironment("Testing")` to load `appsettings.Testing.json` and skip dev-only middleware.

## 6. Replacing Services and the Database

Subclass the factory and override `ConfigureWebHost`. `ConfigureTestServices` runs **after** the app's own registrations, so your replacements win.

```csharp
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

public class ClaimsApiFactory : WebApplicationFactory<Program>
{
    private readonly SqliteConnection _connection = new("DataSource=:memory:");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");

        builder.ConfigureTestServices(services =>
        {
            // Remove the SQL Server registration
            services.RemoveAll<DbContextOptions<ClaimsDbContext>>();

            _connection.Open();   // in-memory SQLite lives as long as the connection is open
            services.AddDbContext<ClaimsDbContext>(o => o.UseSqlite(_connection));

            // Replace other dependencies
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(new FixedClock(new DateOnly(2025, 11, 10)));
        });
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        _connection.Dispose();
    }
}
```

`RemoveAll<T>()` is in `Microsoft.Extensions.DependencyInjection.Extensions`. Recent EF Core versions also register internal configuration types; if the SQL Server provider still appears, remove `IDbContextOptionsConfiguration<ClaimsDbContext>` as well (EF Core 9+), or make the provider choice configurable in `Program.cs`.

**Seeding:** create the schema and seed data once the host is built.

```csharp
public async Task InitializeDatabaseAsync()
{
    using var scope = Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
    await db.Database.EnsureCreatedAsync();
    if (!await db.Claims.AnyAsync())
    {
        db.AddRange(TestData.Patients);
        db.AddRange(TestData.Hospitals);
        db.AddRange(TestData.Policies);
        db.AddRange(TestData.Claims);   // 1001-1007 from the Sample Database page
        await db.SaveChangesAsync();
    }
}
```

### Which database for tests?

| Option | Pros | Cons | Use for |
| --- | --- | --- | --- |
| EF Core InMemory provider | Fastest, zero setup | Not relational: no SQL translation, no constraints, no transactions; queries that fail on SQL Server can pass. Microsoft discourages it for testing | Very simple cases only |
| SQLite in-memory | Fast, real SQL engine, constraints and FKs | Different SQL dialect: `decimal` handling, some functions, `ExecuteUpdate`/raw SQL differences | Quick integration tests where the SQL is portable |
| Real SQL Server via Testcontainers | Exactly production behaviour (T-SQL, collation, rowversion, indexes) | Needs Docker; slower start (seconds), so share one container | The main integration suite |

### Real SQL Server with Testcontainers

```csharp
using Testcontainers.MsSql;

public class SqlServerApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly MsSqlContainer _sql = new MsSqlBuilder()
        .WithImage("mcr.microsoft.com/mssql/server:2022-latest")
        .Build();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        // Override the "ClaimsDb" connection string; read by AddDbContext in Program.cs
        builder.UseSetting("ConnectionStrings:ClaimsDb", _sql.GetConnectionString());
    }

    public async ValueTask InitializeAsync()        // xUnit v3 signature (v2 uses Task)
    {
        await _sql.StartAsync();
        using var scope = Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        await db.Database.MigrateAsync();             // apply real migrations
        await TestData.SeedAsync(db);
    }

    public new async ValueTask DisposeAsync() => await _sql.DisposeAsync();
}

[CollectionDefinition("SqlServer")]
public class SqlServerCollection : ICollectionFixture<SqlServerApiFactory>;

[Collection("SqlServer")]
public class ClaimsApiTests(SqlServerApiFactory factory) { /* tests */ }
```

**Test isolation:** tests sharing one database can affect each other. Options: each test creates its own data (unique ids), wrap each test in a transaction that is rolled back, or reset between tests with the `Respawn` package, which deletes data from all tables quickly.

## 7. Testing Authentication and Authorization

Real JWTs in tests are awkward. Replace the authentication scheme with a fake handler that builds a user from request headers.

```csharp
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;
using SecurityClaim = System.Security.Claims.Claim;

public class TestAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string Scheme = "Test";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-Role", out var role))
            return Task.FromResult(AuthenticateResult.NoResult());   // anonymous -> 401

        SecurityClaim[] claims = [new(ClaimTypes.Name, "test-user"), new(ClaimTypes.Role, role.ToString())];
        var identity = new ClaimsIdentity(claims, Scheme);
        var ticket = new AuthenticationTicket(new ClaimsPrincipal(identity), Scheme);
        return Task.FromResult(AuthenticateResult.Success(ticket));
    }
}
```

Note: `System.Security.Claims.Claim` clashes with the `ClaimsApi.Models.Claim` entity, hence the `SecurityClaim` alias.

```csharp
builder.ConfigureTestServices(services =>
{
    services.AddAuthentication(TestAuthHandler.Scheme)
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.Scheme, _ => { });
    services.PostConfigure<AuthenticationOptions>(o =>
    {
        o.DefaultAuthenticateScheme = TestAuthHandler.Scheme;
        o.DefaultChallengeScheme = TestAuthHandler.Scheme;
    });
});
```

```csharp
[Theory]
[InlineData(null, HttpStatusCode.Unauthorized)]
[InlineData("Viewer", HttpStatusCode.Forbidden)]
[InlineData("ClaimsOfficer", HttpStatusCode.OK)]
public async Task Approve_RespectsCanApproveClaimsPolicy(string? role, HttpStatusCode expected)
{
    var client = factory.CreateClient();
    var request = new HttpRequestMessage(HttpMethod.Post, "/api/claims/1007/approve")
    {
        Content = JsonContent.Create(new ApproveClaimRequest(10_000))
    };
    if (role is not null) request.Headers.Add("X-Test-Role", role);

    var response = await client.SendAsync(request);

    Assert.Equal(expected, response.StatusCode);
}
```

The approval test changes data (claim 1007 becomes Approved), so in a shared database use a claim created by the test itself.

## 8. Asserting Responses and ProblemDetails

```csharp
[Fact]
public async Task GetById_ExistingClaim_ReturnsDto()
{
    var client = factory.CreateClient();

    var dto = await client.GetFromJsonAsync<ClaimDto>("/api/claims/1001");

    Assert.NotNull(dto);
    Assert.Equal("POL-1001", dto.PolicyNo);
    Assert.Equal("Settled", dto.Status);
}

[Fact]
public async Task Approve_AmountAboveClaimAmount_Returns400ProblemDetails()
{
    var client = AuthenticatedClient("ClaimsOfficer");

    var response = await client.PostAsJsonAsync("/api/claims/1002/approve", new ApproveClaimRequest(999_999));

    Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);

    var problem = await response.Content.ReadFromJsonAsync<ValidationProblemDetails>();
    Assert.NotNull(problem);
    Assert.Equal(400, problem.Status);
    Assert.Contains("ApprovedAmount", problem.Errors.Keys);
}
```

```http
POST /api/claims/1002/approve
Content-Type: application/json

{ "approvedAmount": 999999 }

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": { "ApprovedAmount": ["ApprovedAmount cannot exceed Amount."] }
}
```

Also test the 404 path returns ProblemDetails (not an empty body) if your API is configured with `AddProblemDetails()`, and that 409 is returned when approving an already approved claim.

**Snapshot testing:** the `Verify` package can serialise a whole response and compare it to an approved file, which is handy for large JSON and OpenAPI documents.

## 9. Assertion Libraries

| Library | Example | Licence |
| --- | --- | --- |
| Built-in `Assert` (xUnit) | `Assert.Equal(400, problem.Status)` | Open source |
| FluentAssertions | `problem.Status.Should().Be(400)` | v8 (January 2025) moved to a commercial licence for commercial use; v7 and earlier remain Apache 2.0 |
| AwesomeAssertions | Same API as FluentAssertions | Community fork of the open-source FluentAssertions code |
| Shouldly | `problem.Status.ShouldBe(400)` | Open source |

Check current licence terms before upgrading FluentAssertions in a company codebase; pinning v7 or switching to a fork or Shouldly are common responses.

## 10. Naming, Structure and Good Practice

**Naming:** `Method_Scenario_ExpectedResult` is the common convention:

- `ApproveAsync_ClaimNotPending_ThrowsConflict`
- `GetById_UnknownId_Returns404`
- `Create_ClaimDateOutsidePolicy_Returns400`

**Arrange / Act / Assert:** three blocks separated by a blank line, one behaviour per test.

**Good practice:**

- Tests must be independent and runnable in any order; xUnit runs test classes (collections) in parallel by default.
- Pass `CancellationToken` and avoid `Thread.Sleep`; use `FakeTimeProvider` for time.
- Do not assert on log text or internal implementation details; assert on behaviour.
- One logical assertion per test, but several `Assert` calls that check one outcome are fine.
- Treat test code as production code: helpers like `AuthenticatedClient(role)` and `TestData` keep tests short.

## 11. Running Tests and Coverage

```bash
dotnet test                                      # build and run all test projects
dotnet test --filter "FullyQualifiedName~ClaimRules"
dotnet test --filter "Category=Integration"      # [Trait("Category","Integration")]
dotnet test --logger "trx;LogFileName=results.trx"
dotnet test --collect:"XPlat Code Coverage"      # coverlet.collector (in xunit template)
```

Generate an HTML report from the Cobertura XML:

```bash
dotnet tool install -g dotnet-reportgenerator-globaltool
reportgenerator -reports:"**/coverage.cobertura.xml" -targetdir:coverage-report -reporttypes:Html
```

Newer test platforms (Microsoft.Testing.Platform, used by xUnit v3 and MSTest runners) also provide a built-in code coverage extension. Coverage is a guide, not a target: 80% coverage with weak assertions is worse than 60% that checks real rules. Focus on business rules, auth policies and error paths.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Unit test business rules (pure methods, entity methods, validators) heavily; integration test the HTTP API end to end.
- Mock external and non-deterministic dependencies (clock, email, HTTP); do not mock `DbContext`.
- `WebApplicationFactory<Program>` runs the whole pipeline in memory; `public partial class Program {}` exposes `Program` (generated automatically in .NET 10).
- `ConfigureTestServices` replaces registrations after the app's own; remove the old `DbContextOptions` before adding a test database.
- EF Core InMemory is not relational and can hide bugs; prefer SQLite in-memory or real SQL Server via Testcontainers.
- A fake `AuthenticationHandler` lets tests choose roles and test 401/403/200 per policy.
- Assert status code, content type `application/problem+json` and the ProblemDetails body for error paths.
- FluentAssertions v8 is commercially licensed; xUnit `Assert`, Shouldly or AwesomeAssertions are free alternatives.

**Cheat sheet**

```csharp
// Unit
[Theory, InlineData(0), InlineData(120_001)]
public void ValidateApproval_AmountOutOfRange_ReturnsError(decimal a) =>
    Assert.NotNull(ClaimRules.ValidateApproval(PendingClaim(), a));

// NSubstitute
var svc = Substitute.For<IClaimService>();
svc.GetByIdAsync(1001, Arg.Any<CancellationToken>()).Returns(dto);
await notifier.Received(1).ClaimCreatedAsync(Arg.Any<int>(), Arg.Any<CancellationToken>());

// Integration
public partial class Program { }
public class ClaimsApiFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder b) => b.ConfigureTestServices(s =>
    {
        s.RemoveAll<DbContextOptions<ClaimsDbContext>>();
        s.AddDbContext<ClaimsDbContext>(o => o.UseSqlite(conn));
    });
}
var client = factory.CreateClient();
var dto = await client.GetFromJsonAsync<ClaimDto>("/api/claims/1001");
var problem = await response.Content.ReadFromJsonAsync<ValidationProblemDetails>();

// Testcontainers
var sql = new MsSqlBuilder().WithImage("mcr.microsoft.com/mssql/server:2022-latest").Build();
await sql.StartAsync(); builder.UseSetting("ConnectionStrings:ClaimsDb", sql.GetConnectionString());

// CLI
// dotnet test --filter "FullyQualifiedName~Claims" --collect:"XPlat Code Coverage"
```

**Checklist**

- [ ] Unit test "approve only Pending" and "ApprovedAmount ≤ Amount" with boundary values
- [ ] Mock `IClock` and a notification service with NSubstitute or Moq
- [ ] Unit test a controller action and a minimal API handler returning `TypedResults`
- [ ] Write an integration test with `WebApplicationFactory<Program>`
- [ ] Replace SQL Server with SQLite in-memory using `ConfigureTestServices`
- [ ] Run integration tests against SQL Server in Testcontainers with migrations applied
- [ ] Add a fake auth handler and test 401/403/200 for `CanApproveClaims`
- [ ] Assert a 400 `application/problem+json` response with field errors
- [ ] Run tests with a filter and produce a coverage report

**Interview questions (short answers)**

1. **What is the testing pyramid?** Many fast unit tests, fewer integration tests, very few end-to-end tests; cost and slowness grow towards the top.
2. **Unit vs integration test for an API?** Unit tests one class with fakes; integration tests run the real pipeline (routing, binding, filters, auth, EF Core) via HTTP.
3. **What is `WebApplicationFactory`?** A test helper that boots the app in memory with TestServer and provides an `HttpClient` to call it.
4. **Why `public partial class Program {}`?** Top-level statements generate an internal `Program`; the test project needs a public type for `WebApplicationFactory<Program>` (.NET 10 generates it automatically).
5. **What does `ConfigureTestServices` do?** Registers service overrides after the app's own registrations so test doubles replace real services.
6. **Why not use EF Core InMemory for tests?** It is not a relational database: no SQL translation, constraints or transactions, so tests can pass while production fails.
7. **What is Testcontainers?** A library that starts real dependencies (SQL Server, Redis) in Docker containers for tests and disposes them after.
8. **How do you test authorization?** Replace the auth scheme with a fake handler that issues a principal with the chosen roles, then assert 401/403/200.
9. **Mock vs stub vs fake?** Stub returns canned data; mock also verifies interactions; fake is a working lightweight implementation (e.g. SQLite database, `FakeTimeProvider`).
10. **What should you not mock?** The class under test, `DbContext`, and simple value types; prefer real implementations or fakes.
11. **How do you keep integration tests isolated?** Unique data per test, transactions rolled back, or resetting with Respawn; share only the container.
12. **How do you test time-dependent code?** Inject `TimeProvider` (or an `IClock`) and use `FakeTimeProvider` in tests.
13. **What is the FluentAssertions licensing change?** Version 8 requires a paid licence for commercial use; v7 stays open source, and alternatives include Shouldly and AwesomeAssertions.
14. **How do you measure coverage in .NET?** `dotnet test --collect:"XPlat Code Coverage"` with coverlet, then ReportGenerator for HTML.
15. **A good test name?** `Method_Scenario_ExpectedResult`, e.g. `Approve_ClaimNotPending_Returns409`.
