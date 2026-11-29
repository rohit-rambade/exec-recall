# GraphQL with Hot Chocolate

How to add a GraphQL endpoint to ClaimsApi with Hot Chocolate: what GraphQL is and how it compares to REST and gRPC, schema-first thinking with C# classes, EF Core projections, filtering, sorting and paging, DataLoaders for the N+1 problem, mutations with typed errors, real-time subscriptions, authorization, securing the endpoint, a .NET client, and when GraphQL is the wrong choice. Code assumes Hot Chocolate 14/15; several API names have changed between major versions, so check the docs for the version you install.

## 1. What GraphQL Is

**GraphQL** is a query language for APIs and a runtime that executes those queries against a **typed schema**. Instead of many resource URLs, there is one endpoint (usually `POST /graphql`) and the **client chooses which fields it wants**.

| Concept | Meaning | ClaimsApi example |
| --- | --- | --- |
| **Schema** | Strongly typed description of everything the API exposes (types, fields, arguments) | `type Claim { claimId: Int!, amount: Decimal!, policy: Policy!, ... }` |
| **Query** | Read operation (root type `Query`) | `claimById(id: 1001) { status amount }` |
| **Mutation** | Write operation (root type `Mutation`), executed in order | `approveClaim(input: {...})` |
| **Subscription** | Long-lived operation that pushes events, usually over WebSockets | `onClaimApproved { claimId approvedAmount }` |
| **Resolver** | The function that produces a field's value | A C# method that queries `ClaimsDbContext` |
| **Introspection** | Querying the schema itself (`__schema`) | Powers IDE autocomplete and code generators |

A query and its response have the same shape:

```graphql
query {
  claimById(id: 1001) {
    claimId
    status
    amount
    policy { policyNo patient { name } }
  }
}
```

```json
{
  "data": {
    "claimById": {
      "claimId": 1001,
      "status": "SETTLED",
      "amount": 45000,
      "policy": { "policyNo": "POL-1001", "patient": { "name": "Ravi Kumar" } }
    }
  }
}
```

`!` means non-null. Lists are `[Claim!]!`. Enum values are conventionally `UPPER_CASE`, so `ClaimStatus.Settled` becomes `SETTLED`.

## 2. Over-fetching, Under-fetching and the Comparison with REST and gRPC

**Over-fetching**: the client gets more than it needs. A mobile claims list only needs id, status and amount, but `GET /api/claims` returns all eight `ClaimDto` fields for every row.

**Under-fetching**: one call is not enough. A "claim detail" screen needs the claim, the policy, the patient, the hospital and the patient's other claims, so REST needs `GET /api/claims/1002`, then `GET /api/patients/101`, then `GET /api/policies/1/claims`: three round trips (or a custom endpoint for that screen).

GraphQL solves both: one request, exactly the requested fields, nested as deep as the schema allows.

| | REST | GraphQL | gRPC |
| --- | --- | --- | --- |
| Endpoints | Many URLs, one per resource | One endpoint | One service per contract, many methods |
| Who shapes the response | Server | **Client** (selection set) | Server (message definition) |
| Contract | OpenAPI (optional) | Schema (required, introspectable) | `.proto` (required) |
| Format | JSON | JSON | Protobuf binary |
| Transport | HTTP | HTTP POST/GET, WebSockets/SSE for subscriptions | HTTP/2 |
| HTTP caching | Easy (GET, ETags, CDN) | Hard (mostly POST; needs persisted operations) | None |
| Errors | HTTP status codes | `errors` array in the body (often with 200) | Status codes |
| Versioning | URL/header versions | Evolve the schema, `@deprecated` fields | Package versions, field numbers |
| Real-time | SSE/SignalR separately | Subscriptions | Streaming |
| Best for | Public, cacheable, resource APIs | Rich UIs aggregating many entities, many client types | Internal service-to-service, streaming |

A common pattern is a GraphQL **backend-for-frontend (BFF)** that the web and mobile apps call, sitting on top of REST or gRPC services.

## 3. Setting Up Hot Chocolate

**Hot Chocolate** (by ChilliCream) is the most widely used GraphQL server for .NET. It runs as ASP.NET Core middleware inside ClaimsApi, next to the controllers.

```bash
dotnet add package HotChocolate.AspNetCore
dotnet add package HotChocolate.Data.EntityFramework   # projections/filtering/sorting on IQueryable + EF helpers
dotnet add package HotChocolate.AspNetCore.Authorization
```

Keep all `HotChocolate.*` packages on the same version.

```csharp
// Program.cs
builder.Services.AddDbContextPool<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));

builder.Services
    .AddGraphQLServer()
    .AddQueryType<Query>()
    .AddMutationType<Mutation>()
    .AddProjections()
    .AddFiltering()
    .AddSorting();

var app = builder.Build();

app.MapControllers();
app.MapGraphQL();          // POST/GET /graphql (+ the IDE when opened in a browser)

app.Run();
```

Open `https://localhost:5001/graphql` in a browser and Hot Chocolate serves its GraphQL IDE: **Nitro** in recent versions (formerly called **Banana Cake Pop**). It provides schema browsing, autocomplete and query history. Disable or restrict it in production (`MapGraphQL().WithOptions(new GraphQLServerOptions { Tool = { Enable = false } })`; option names vary by version).

To see the schema as SDL: `GET /graphql?sdl`, or export it in CI with the `HotChocolate.AspNetCore.CommandLine` integration (`dotnet run -- schema export`).

## 4. Annotation-Based Schema: Query for Claims, Policies and Hospitals

Hot Chocolate supports three styles: **implementation-first / annotation-based** (plain C# classes and attributes, inferred schema), code-first (`ObjectType<T>` descriptors) and schema-first (SDL). Annotation-based is the default choice.

```csharp
// GraphQL/Query.cs
using ClaimsApi.Data;
using ClaimsApi.Models;
using HotChocolate.Data;
using Microsoft.EntityFrameworkCore;

namespace ClaimsApi.GraphQL;

public class Query
{
    [UsePaging(IncludeTotalCount = true, MaxPageSize = 50)]
    [UseProjection]
    [UseFiltering]
    [UseSorting]
    public IQueryable<Claim> GetClaims(ClaimsDbContext db) => db.Claims.AsNoTracking();

    [UseFirstOrDefault]
    [UseProjection]
    public IQueryable<Claim> GetClaimById(int id, ClaimsDbContext db) =>
        db.Claims.AsNoTracking().Where(c => c.ClaimId == id);

    [UseProjection]
    [UseFiltering]
    public IQueryable<Policy> GetPolicies(ClaimsDbContext db) => db.Policies.AsNoTracking();

    public async Task<List<Hospital>> GetHospitals(ClaimsDbContext db, CancellationToken ct) =>
        await db.Hospitals.AsNoTracking().OrderBy(h => h.Name).ToListAsync(ct);
}
```

What Hot Chocolate infers:

- `GetClaims` becomes field `claims` (the `Get` prefix and `Async` suffix are removed, names are camelCased).
- Entity classes become object types; navigation properties (`Claim.Policy`, `Policy.Patient`, `Policy.Claims`) become nested fields.
- `ClaimStatus` becomes a GraphQL enum (`PENDING`, `APPROVED`, `REJECTED`, `SETTLED`); `decimal` becomes `Decimal`; non-nullable reference types become `!` (with nullable reference types enabled).
- Method parameters registered in DI (`ClaimsDbContext`, `IClaimService`, `ILogger<T>`) are **injected as services** in recent versions; older versions needed `[Service]`. `CancellationToken` is the request's abort token.

Generated SDL (abridged):

```graphql
type Query {
  claims(first: Int, after: String, last: Int, before: String,
         where: ClaimFilterInput, order: [ClaimSortInput!]): ClaimsConnection
  claimById(id: Int!): Claim
  policies(where: PolicyFilterInput): [Policy!]!
  hospitals: [Hospital!]!
}

type Claim {
  claimId: Int!
  policyId: Int!
  policy: Policy
  hospitalId: Int!
  hospital: Hospital
  claimDate: Date!          # the DateOnly scalar name depends on the version
  amount: Decimal!
  approvedAmount: Decimal
  status: ClaimStatus!
}

enum ClaimStatus { PENDING APPROVED REJECTED SETTLED }
```

**Entities or DTOs?** Exposing EF entities lets `[UseProjection]` translate the selection set into SQL, which is the main productivity win. The schema is still yours to shape: hide fields with `[GraphQLIgnore]`, rename with `[GraphQLName]`, describe with `[GraphQLDescription]`, or define a separate GraphQL model if the entities contain things you never want to expose. Do not expose sensitive columns by accident; review the generated schema.

**Source generator style (v14+):** with the `HotChocolate.Types.Analyzers` source generator you can write `[QueryType] public static partial class ClaimQueries { ... }` and register everything with `.AddTypes()`. Same resolvers, less registration code. Both styles work; the examples here use the classic classes for clarity.

## 5. EF Core Integration: Projection, Filtering, Sorting, Paging

The middleware attributes compose an `IQueryable` pipeline that EF Core translates into a single SQL query. **Order matters** and must be:

```text
[UsePaging] -> [UseProjection] -> [UseFiltering] -> [UseSorting]
```

| Attribute | Adds | Effect on SQL |
| --- | --- | --- |
| `[UseProjection]` | nothing to the API | `SELECT` only the requested columns; joins for requested navigations |
| `[UseFiltering]` | `where:` argument | `WHERE` clause |
| `[UseSorting]` | `order:` argument | `ORDER BY` |
| `[UsePaging]` | `first/after/last/before`, connection type | `OFFSET/FETCH` or keyset paging; `COUNT` if `totalCount` is requested |
| `[UseOffsetPaging]` | `skip/take`, collection segment | `OFFSET/FETCH` |

Query: pending claims above 10,000, newest first, with hospital names.

```graphql
query PendingClaims {
  claims(
    where: { status: { eq: PENDING }, amount: { gt: 10000 } }
    order: [{ claimDate: DESC }]
    first: 10
  ) {
    totalCount
    nodes {
      claimId
      claimDate
      amount
      hospital { name city }
      policy { policyNo patient { name } }
    }
    pageInfo { hasNextPage endCursor }
  }
}
```

```json
{
  "data": {
    "claims": {
      "totalCount": 2,
      "nodes": [
        {
          "claimId": 1007,
          "claimDate": "2025-11-05",
          "amount": 15000,
          "hospital": { "name": "City Care", "city": "Pune" },
          "policy": { "policyNo": "POL-1004", "patient": { "name": "Kavya Nair" } }
        },
        {
          "claimId": 1002,
          "claimDate": "2025-09-02",
          "amount": 120000,
          "hospital": { "name": "Lifeline", "city": "Mumbai" },
          "policy": { "policyNo": "POL-1001", "patient": { "name": "Ravi Kumar" } }
        }
      ],
      "pageInfo": { "hasNextPage": false, "endCursor": "MQ==" }
    }
  }
}
```

The SQL EF Core generates selects only `ClaimId`, `ClaimDate`, `Amount`, hospital `Name`/`City`, `PolicyNo` and patient `Name`, joined in one round trip. That is the over-fetching fix reaching all the way to the database.

Policies with their claims (nested selection, no extra endpoint):

```graphql
query {
  policies(where: { policyNo: { eq: "POL-1002" } }) {
    policyNo
    sumInsured
    patient { name city }
    claims { claimId status amount approvedAmount }
  }
}
```

```json
{
  "data": {
    "policies": [
      {
        "policyNo": "POL-1002",
        "sumInsured": 300000,
        "patient": { "name": "Sunita Shah", "city": "Mumbai" },
        "claims": [
          { "claimId": 1003, "status": "APPROVED", "amount": 30000, "approvedAmount": 30000 },
          { "claimId": 1004, "status": "REJECTED", "amount": 85000, "approvedAmount": 0 }
        ]
      }
    ]
  }
}
```

**Restrict what can be filtered or sorted** so clients cannot filter on unindexed columns:

```csharp
public class ClaimFilterType : FilterInputType<Claim>
{
    protected override void Configure(IFilterInputTypeDescriptor<Claim> d)
    {
        d.BindFieldsExplicitly();
        d.Field(c => c.Status);
        d.Field(c => c.ClaimDate);
        d.Field(c => c.Amount);
        d.Field(c => c.HospitalId);
    }
}

[UseFiltering(typeof(ClaimFilterType))]
```

**Global paging defaults:**

```csharp
builder.Services.AddGraphQLServer()
    .ModifyPagingOptions(o => { o.DefaultPageSize = 10; o.MaxPageSize = 50; o.IncludeTotalCount = true; });
```

**DbContext and parallel resolvers:** GraphQL may execute sibling fields in parallel, and a `DbContext` is not thread-safe. Recent Hot Chocolate versions handle the request-scoped `DbContext` case for you (and the EF integration offers DbContext-factory based registration); older versions required `RegisterDbContext<T>(DbContextKind.Pooled)`. If you see "A second operation was started on this context instance", check the Hot Chocolate EF Core docs for your version and use a pooled `DbContext` factory.

## 6. The N+1 Problem and DataLoaders

Projections handle navigation properties inside one `IQueryable`. But a field resolved by **its own resolver** runs once per parent object. Suppose `Claim` gets a computed `hospital` field from a service:

```csharp
[ExtendObjectType<Claim>]
public class ClaimExtensions
{
    // BAD: one SQL query per claim
    public async Task<Hospital?> GetHospitalDetails([Parent] Claim claim, ClaimsDbContext db, CancellationToken ct) =>
        await db.Hospitals.FindAsync([claim.HospitalId], ct);
}
```

Query 50 claims and you run 1 query for the claims + **50** queries for hospitals: the **N+1 problem**. It is worse in GraphQL than in REST because clients choose arbitrary nesting.

A **DataLoader** collects all keys requested during one execution step, makes **one batched call**, and caches results for the rest of the request.

```mermaid
sequenceDiagram
    participant E as Execution engine
    participant R as hospital resolvers (x50)
    participant DL as HospitalByIdDataLoader
    participant DB as SQL Server
    E->>R: resolve hospital for 50 claims
    R->>DL: LoadAsync(1), LoadAsync(2), LoadAsync(1)...
    DL->>DB: SELECT ... FROM Hospitals WHERE HospitalId IN (1, 2, 3)
    DB-->>DL: 3 rows
    DL-->>R: results matched by key
```

**Source-generated DataLoader (v14+, recommended):** write a static method; the generator creates `IHospitalByIdDataLoader` and registers it via `.AddTypes()` (or the generated registration method).

```csharp
// GraphQL/DataLoaders.cs
using HotChocolate;   // [DataLoader]

namespace ClaimsApi.GraphQL;

public static class DataLoaders
{
    [DataLoader]
    public static async Task<IReadOnlyDictionary<int, Hospital>> GetHospitalByIdAsync(
        IReadOnlyList<int> ids, ClaimsDbContext db, CancellationToken ct) =>
        await db.Hospitals.AsNoTracking()
            .Where(h => ids.Contains(h.HospitalId))
            .ToDictionaryAsync(h => h.HospitalId, ct);

    [DataLoader]   // one-to-many: group claims by policy
    public static async Task<ILookup<int, Claim>> GetClaimsByPolicyIdAsync(
        IReadOnlyList<int> policyIds, ClaimsDbContext db, CancellationToken ct)
    {
        var claims = await db.Claims.AsNoTracking().Where(c => policyIds.Contains(c.PolicyId)).ToListAsync(ct);
        return claims.ToLookup(c => c.PolicyId);
    }
}
```

**Class-based DataLoader** (works across versions):

```csharp
public class HospitalByIdDataLoader(
    IDbContextFactory<ClaimsDbContext> dbFactory,
    IBatchScheduler batchScheduler,
    DataLoaderOptions options)
    : BatchDataLoader<int, Hospital>(batchScheduler, options)
{
    protected override async Task<IReadOnlyDictionary<int, Hospital>> LoadBatchAsync(
        IReadOnlyList<int> keys, CancellationToken ct)
    {
        await using var db = await dbFactory.CreateDbContextAsync(ct);
        return await db.Hospitals.Where(h => keys.Contains(h.HospitalId)).ToDictionaryAsync(h => h.HospitalId, ct);
    }
}

builder.Services.AddGraphQLServer().AddDataLoader<HospitalByIdDataLoader>();
```

Use it in the resolver:

```csharp
[ExtendObjectType<Claim>]
public class ClaimExtensions
{
    // GOOD: one query for all claims in the response
    public Task<Hospital?> GetHospitalDetails([Parent] Claim claim, IHospitalByIdDataLoader loader, CancellationToken ct) =>
        loader.LoadAsync(claim.HospitalId, ct);
}
```

| DataLoader kind | Key to value | Example |
| --- | --- | --- |
| `BatchDataLoader<TKey, TValue>` | one-to-one | hospital by id |
| `GroupedDataLoader<TKey, TValue>` | one-to-many | claims by policy id |
| `CacheDataLoader<TKey, TValue>` | one key at a time, cached per request | expensive single lookups |

Type extensions (`[ExtendObjectType<T>]`, or `[ObjectType<T>] static partial class` with the source generator) are registered with `.AddTypeExtension<ClaimExtensions>()` or `.AddTypes()`.

## 7. Mutations, Input Types and Errors

Mutations reuse `IClaimService`, so business rules live in one place for REST, gRPC and GraphQL.

```csharp
// GraphQL/Mutation.cs
using ClaimsApi.Dtos;
using ClaimsApi.Services;
using HotChocolate.Authorization;

namespace ClaimsApi.GraphQL;

public class Mutation
{
    [Error<ClaimNotFoundException>]
    [Error<ClaimValidationException>]
    public async Task<ClaimDto> CreateClaim(CreateClaimRequest input, IClaimService claims, CancellationToken ct) =>
        (await claims.CreateAsync(input, ct)).OrThrow();

    [Authorize(Policy = "CanApproveClaims")]
    [Error<ClaimNotFoundException>]
    [Error<ClaimValidationException>]
    [Error<ClaimStateException>]
    public async Task<ClaimDto> ApproveClaim(
        int claimId, decimal approvedAmount,
        IClaimService claims, ITopicEventSender events, CancellationToken ct)
    {
        var dto = (await claims.ApproveAsync(claimId, new ApproveClaimRequest(approvedAmount), ct)).OrThrow();
        await events.SendAsync(nameof(Subscription.OnClaimApproved), dto, ct);
        return dto;
    }
}
```

Errors as exceptions mapped from `ServiceResult<T>` (page 08's result type):

```csharp
public class ClaimNotFoundException(string message) : Exception(message);
public class ClaimValidationException(string message) : Exception(message);
public class ClaimStateException(string message) : Exception(message);

public static class ServiceResultGraphQLExtensions
{
    public static T OrThrow<T>(this ServiceResult<T> r) => r.Error switch
    {
        ServiceError.None     => r.Value!,
        ServiceError.NotFound => throw new ClaimNotFoundException(r.Message ?? "Claim not found."),
        ServiceError.Invalid  => throw new ClaimValidationException(r.Message!),
        ServiceError.Conflict => throw new ClaimStateException(r.Message!),
        _ => throw new InvalidOperationException("Unexpected error.")
    };
}
```

**Mutation conventions** turn this into the recommended GraphQL shape: a single `input` argument, a payload type, and an `errors` union of typed errors.

```csharp
builder.Services.AddGraphQLServer()
    .AddMutationConventions(applyToAllMutations: true);
```

Generated schema (abridged):

```graphql
type Mutation {
  createClaim(input: CreateClaimInput!): CreateClaimPayload!
  approveClaim(input: ApproveClaimInput!): ApproveClaimPayload!
}
input ApproveClaimInput { claimId: Int!, approvedAmount: Decimal! }
type ApproveClaimPayload { claimDto: ClaimDto, errors: [ApproveClaimError!] }
union ApproveClaimError = ClaimNotFoundError | ClaimValidationError | ClaimStateError
```

(The payload field name is derived from the return type; rename with `[UseMutationConvention(PayloadFieldName = "claim")]`.)

Request and two responses:

```graphql
mutation {
  approveClaim(input: { claimId: 1002, approvedAmount: 100000 }) {
    claim { claimId status approvedAmount }
    errors {
      __typename
      ... on Error { message }
    }
  }
}
```

```json
{
  "data": {
    "approveClaim": {
      "claim": { "claimId": 1002, "status": "Approved", "approvedAmount": 100000 },
      "errors": null
    }
  }
}
```

Approving claim 1001 (already `Settled`):

```json
{
  "data": {
    "approveClaim": {
      "claim": null,
      "errors": [ { "__typename": "ClaimStateError", "message": "Only a pending claim can be approved." } ]
    }
  }
}
```

Note `status` here is the `string` from `ClaimDto`, not the enum; return entities or a GraphQL-specific type if you want enum values.

**Two kinds of errors in GraphQL:**

| Kind | Where | When |
| --- | --- | --- |
| Domain errors (expected) | `data.<mutation>.errors` (mutation conventions) | Validation failed, wrong state, not found. Typed, part of the schema, clients handle them in code |
| Execution errors (unexpected) | Top-level `errors` array with `message`, `path`, `extensions.code` | Exceptions, auth failures, syntax errors. Data for that field becomes `null` |

Unhandled exceptions show "Unexpected Execution Error" unless `ModifyRequestOptions(o => o.IncludeExceptionDetails = isDev)`; customise with an `IErrorFilter`. HTTP status: for the `application/graphql-response+json` media type (GraphQL over HTTP spec), Hot Chocolate returns non-200 codes for requests that fail entirely (e.g. invalid query); partial failures still return 200 with both `data` and `errors`. Do not rely on HTTP status alone.

## 8. Subscriptions: "Claim Approved" over WebSockets

```bash
dotnet add package HotChocolate.Subscriptions.Redis   # optional, for multiple servers
```

```csharp
// GraphQL/Subscription.cs
namespace ClaimsApi.GraphQL;

public class Subscription
{
    [Subscribe]
    [Topic]                                   // topic name defaults to the method name
    public ClaimDto OnClaimApproved([EventMessage] ClaimDto claim) => claim;

    // Dynamic topic from an argument: the topic is the hospitalId value, e.g. "1".
    // The publisher sends with SendAsync(claim.HospitalId.ToString(), dto).
    [Subscribe]
    [Topic("{" + nameof(hospitalId) + "}")]
    public ClaimDto OnHospitalClaimChanged(int hospitalId, [EventMessage] ClaimDto claim) => claim;
}
```

```csharp
builder.Services.AddGraphQLServer()
    .AddSubscriptionType<Subscription>()
    .AddInMemorySubscriptions();              // single server; .AddRedisSubscriptions(...) for scale-out

app.UseWebSockets();                          // before MapGraphQL
app.MapGraphQL();
```

The `ApproveClaim` mutation publishes with `ITopicEventSender.SendAsync(topic, message)`. A client (the Nitro IDE, Apollo Client, or StrawberryShake) subscribes:

```graphql
subscription {
  onClaimApproved { claimId patientName approvedAmount }
}
```

Each approval pushes:

```json
{ "data": { "onClaimApproved": { "claimId": 1002, "patientName": "Ravi Kumar", "approvedAmount": 100000 } } }
```

Transport is the `graphql-transport-ws` WebSocket protocol (and the legacy `subscriptions-transport-ws`); recent versions also support subscriptions over Server-Sent Events. Authenticate the WebSocket by sending the JWT in the connection-init payload and handling it in a socket session interceptor (`ISocketSessionInterceptor`), because browsers cannot set the `Authorization` header on WebSockets. Compare with SignalR and SSE on the Real-Time & Files page.

## 9. Authorization

GraphQL uses ASP.NET Core authentication (JWT from the Authentication with JWT page) and policies (Authorization page), but you must use **Hot Chocolate's** `[Authorize]` so it is applied per field.

```csharp
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"));

builder.Services.AddGraphQLServer()
    .AddAuthorization()       // HotChocolate.AspNetCore.Authorization
    .AddQueryType<Query>()
    .AddMutationType<Mutation>();

app.UseAuthentication();
app.UseAuthorization();
app.MapGraphQL();
```

```csharp
using HotChocolate.Authorization;   // NOT Microsoft.AspNetCore.Authorization

[Authorize]                                        // every field on Query requires a logged-in user
public class Query
{
    [Authorize(Roles = new[] { "Admin" })]
    public IQueryable<Patient> GetPatients(ClaimsDbContext db) => db.Patients;
}

[Authorize(Policy = "CanApproveClaims")]           // on a mutation (section 7)
```

- Using `Microsoft.AspNetCore.Authorization.AuthorizeAttribute` on a resolver is silently ignored by older versions (or flagged by recent ones); always import `HotChocolate.Authorization`.
- An unauthorized field returns `null` plus an error with code `AUTH_NOT_AUTHORIZED` (or `AUTH_NOT_AUTHENTICATED`); other fields in the same query still resolve.
- `[Authorize]` on the endpoint itself: `app.MapGraphQL().RequireAuthorization()` blocks the whole endpoint, including introspection.
- Authorization on a type (`[Authorize]` on `Patient`) protects it wherever it appears in the graph, which is important because nested selections can reach the same data through many paths.
- Row-level rules (a hospital user only sees its own claims) belong in the resolver's `IQueryable` (`Where(c => c.HospitalId == userHospitalId)`), not in field authorization.

## 10. Securing the Endpoint

A single endpoint that accepts arbitrary queries is a denial-of-service risk. A malicious query can nest `policies { claims { policy { claims { ... } } } }` deeply or request thousands of rows.

| Protection | Hot Chocolate | Notes |
| --- | --- | --- |
| **Max depth** | `.AddMaxExecutionDepthRule(8)` | Rejects queries nested deeper than N |
| **Cost analysis** | Built in and enabled by default in v14+; tune with `.ModifyCostOptions(o => { o.MaxFieldCost = ...; o.MaxTypeCost = ...; })` | Static cost of fields and list sizes; rejects expensive queries before execution |
| **Paging limits** | `MaxPageSize`, `[UsePaging]` on every list | Never return unbounded lists |
| **Execution timeout** | `.ModifyRequestOptions(o => o.ExecutionTimeout = TimeSpan.FromSeconds(10))` | |
| **Introspection** | Disable in production (`.DisableIntrospection(!isDev)` in recent versions; older versions use an introspection validation rule) | Hides the schema map from attackers; clients use a published schema |
| **Exception details** | `IncludeExceptionDetails = isDev` | No stack traces in production |
| **Trusted documents / persisted operations** | `.UsePersistedOperationPipeline()` with a store (file system, Redis) and only allow known operation ids | Strongest option for first-party clients; also enables GET + HTTP caching |
| **Rate limiting** | ASP.NET Core rate limiter on `/graphql` (see Rate Limiting page) | Count by cost, not just requests, where possible |
| **Batching / aliases** | Limit operation batching; cost analysis covers alias abuse | `a1: claims {...} a2: claims {...}` |

```csharp
var isDev = builder.Environment.IsDevelopment();

builder.Services.AddGraphQLServer()
    .AddQueryType<Query>()
    .AddMaxExecutionDepthRule(8)
    .ModifyPagingOptions(o => o.MaxPageSize = 50)
    .ModifyRequestOptions(o =>
    {
        o.IncludeExceptionDetails = isDev;
        o.ExecutionTimeout = TimeSpan.FromSeconds(10);
    })
    .DisableIntrospection(!isDev);   // API name varies by version
```

## 11. A .NET Client with StrawberryShake

**StrawberryShake** is ChilliCream's GraphQL client: it downloads the schema, and generates a typed client from `.graphql` operation files at build time (similar to gRPC codegen).

```bash
dotnet new tool-manifest
dotnet tool install StrawberryShake.Tools
dotnet add package StrawberryShake.Server          # .Blazor / .Maui variants exist
dotnet graphql init https://localhost:5001/graphql -n ClaimsGraphClient -p ./GraphQL
```

```graphql
# GraphQL/GetPendingClaims.graphql
query GetPendingClaims {
  claims(where: { status: { eq: PENDING } }) {
    nodes { claimId amount policy { patient { name } } }
  }
}
```

```csharp
builder.Services.AddClaimsGraphClient()
    .ConfigureHttpClient(c => c.BaseAddress = new Uri("https://localhost:5001/graphql"));

public class PendingReport(IClaimsGraphClient client)
{
    public async Task PrintAsync(CancellationToken ct)
    {
        var result = await client.GetPendingClaims.ExecuteAsync(ct);
        result.EnsureNoErrors();
        foreach (var c in result.Data!.Claims!.Nodes!)
            Console.WriteLine($"{c.ClaimId} {c.Policy?.Patient?.Name} {c.Amount}");   // 1002 Ravi Kumar 120000
    }
}
```

Alternatives: a plain `HttpClient` POSTing `{ "query": "...", "variables": {...} }` (fine for a few queries), or GraphQL.Client. JavaScript front ends typically use Apollo Client, urql or Relay.

```http
POST /graphql
Content-Type: application/json

{ "query": "query($id:Int!){ claimById(id:$id){ claimId status } }", "variables": { "id": 1007 } }

HTTP/1.1 200 OK
Content-Type: application/graphql-response+json

{ "data": { "claimById": { "claimId": 1007, "status": "PENDING" } } }
```

Always send values as **variables**, never string-concatenated into the query (same reason as SQL parameters).

## 12. When GraphQL Is the Wrong Choice

- **Simple CRUD with one client**: REST with good DTOs is less machinery.
- **Public APIs that need HTTP caching/CDNs**: REST GETs cache naturally; GraphQL needs persisted operations to come close.
- **Service-to-service calls**: gRPC is faster and has streaming; GraphQL's flexibility adds little when one team controls both ends.
- **File uploads and binary downloads**: possible (multipart spec) but awkward; use REST endpoints.
- **Teams without capacity for the operational extras**: cost limits, DataLoaders, schema governance, monitoring per field. Unprotected GraphQL is easy to overload.
- **Strict per-endpoint rate limits, simple monitoring and status-code based alerting**: one endpoint returning 200 for partial failures needs GraphQL-aware observability (Hot Chocolate supports OpenTelemetry instrumentation via `HotChocolate.Diagnostics`).

GraphQL shines for a UI-driven BFF aggregating claims, policies, patients and hospitals for several front ends with different data needs.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- GraphQL: one endpoint, a typed schema, client-selected fields; queries read, mutations write (serially), subscriptions push.
- It fixes over-fetching and under-fetching but moves complexity (cost, N+1, caching) to the server.
- Hot Chocolate: `AddGraphQLServer()` + `MapGraphQL()`; annotation-based `Query`/`Mutation` classes; Nitro (formerly Banana Cake Pop) IDE at `/graphql`.
- Return `IQueryable<T>` with `[UsePaging] [UseProjection] [UseFiltering] [UseSorting]` (that order) to push selection, filters and sorting into SQL.
- Separate resolvers per parent cause N+1; DataLoaders batch keys into one query per request step.
- Mutation conventions give `input` objects, payloads and typed `errors` unions; unexpected failures go in the top-level `errors` array.
- Subscriptions: `[Subscribe]` + `[Topic]`, `ITopicEventSender`, `UseWebSockets()`, Redis for multiple servers.
- Use `HotChocolate.Authorization.AuthorizeAttribute`; authorize types, not just root fields.
- Protect the endpoint: depth limit, cost analysis, paging limits, timeouts, no introspection or exception details in production, trusted documents for first-party clients.
- API names differ between Hot Chocolate 13, 14 and 15; pin versions and check the docs.

**Cheat sheet**

```csharp
builder.Services.AddGraphQLServer()
    .AddQueryType<Query>().AddMutationType<Mutation>().AddSubscriptionType<Subscription>()
    .AddTypeExtension<ClaimExtensions>()          // or .AddTypes() with the source generator
    .AddDataLoader<HospitalByIdDataLoader>()
    .AddProjections().AddFiltering().AddSorting()
    .AddMutationConventions(applyToAllMutations: true)
    .AddAuthorization()
    .AddInMemorySubscriptions()
    .AddMaxExecutionDepthRule(8)
    .ModifyPagingOptions(o => o.MaxPageSize = 50)
    .ModifyRequestOptions(o => o.IncludeExceptionDetails = isDev);

app.UseWebSockets();
app.UseAuthentication(); app.UseAuthorization();
app.MapGraphQL();                                  // /graphql

[UsePaging] [UseProjection] [UseFiltering] [UseSorting]
public IQueryable<Claim> GetClaims(ClaimsDbContext db) => db.Claims.AsNoTracking();

[DataLoader]
public static async Task<IReadOnlyDictionary<int, Hospital>> GetHospitalByIdAsync(
    IReadOnlyList<int> ids, ClaimsDbContext db, CancellationToken ct) =>
    await db.Hospitals.Where(h => ids.Contains(h.HospitalId)).ToDictionaryAsync(h => h.HospitalId, ct);

[Authorize(Policy = "CanApproveClaims")] [Error<ClaimStateException>]
public async Task<ClaimDto> ApproveClaim(int claimId, decimal approvedAmount, IClaimService s, ITopicEventSender ev, CancellationToken ct) { ... }

[Subscribe] [Topic] public ClaimDto OnClaimApproved([EventMessage] ClaimDto claim) => claim;
```

```graphql
query { claims(where: { status: { eq: PENDING } }, order: [{ claimDate: DESC }], first: 10) {
  totalCount nodes { claimId amount hospital { name } } pageInfo { hasNextPage endCursor } } }
```

**Checklist**

- [ ] Add Hot Chocolate to ClaimsApi and browse the schema in Nitro at `/graphql`
- [ ] Expose `claims`, `claimById`, `policies` and `hospitals` from a `Query` class
- [ ] Add projection, filtering, sorting and paging in the correct attribute order and check the generated SQL
- [ ] Restrict filterable fields with a custom `FilterInputType<Claim>`
- [ ] Reproduce the N+1 problem in a type extension and fix it with a DataLoader
- [ ] Implement `createClaim` and `approveClaim` with mutation conventions and typed errors
- [ ] Publish and receive an `onClaimApproved` subscription over WebSockets
- [ ] Protect fields and mutations with `HotChocolate.Authorization` and the `CanApproveClaims` policy
- [ ] Configure depth limit, cost limits, timeouts, and disable introspection in production
- [ ] Generate a typed StrawberryShake client and call a query with variables

**Interview questions (short answers)**

1. **What is GraphQL?** A query language and runtime for APIs where clients send queries against a typed schema to a single endpoint and receive exactly the fields they request.
2. **What problems does GraphQL solve compared to REST?** Over-fetching (too many fields) and under-fetching (multiple round trips) by letting the client choose fields and nest related data in one request.
3. **Query vs mutation vs subscription?** Queries read (fields may run in parallel), mutations write (top-level fields run serially), subscriptions push events over a long-lived connection.
4. **What is a resolver?** The function that produces a field's value; in Hot Chocolate, a property or method on a C# class.
5. **What does `[UseProjection]` do?** Translates the GraphQL selection set into an EF Core `Select`, so SQL only reads the requested columns and joins.
6. **Why does the order of `[UsePaging]`, `[UseProjection]`, `[UseFiltering]`, `[UseSorting]` matter?** They are middleware applied to the `IQueryable`; the documented order (paging, projection, filtering, sorting) produces correct and efficient queries.
7. **What is the N+1 problem in GraphQL and how is it solved?** A nested field resolver runs once per parent, causing N extra queries; a DataLoader batches the keys into one query and caches results per request.
8. **How are errors returned in GraphQL?** Unexpected errors go in the top-level `errors` array (with `path` and `extensions`), often alongside partial `data` and HTTP 200; expected domain errors are best modelled as typed errors in the mutation payload.
9. **What are mutation conventions in Hot Chocolate?** A feature that generates `input` types, payload types and an `errors` union from mutation methods and `[Error<T>]` attributes.
10. **How do subscriptions work in Hot Chocolate?** `[Subscribe]` methods on a subscription type receive `[EventMessage]` values published through `ITopicEventSender`, delivered to clients over WebSockets (or SSE); a Redis provider supports multiple servers.
11. **How do you authorize in Hot Chocolate?** Add `AddAuthorization()` and use `HotChocolate.Authorization.AuthorizeAttribute` with roles or ASP.NET Core policies on types, fields or mutations.
12. **How do you protect a GraphQL API from expensive queries?** Max depth, cost analysis, paging limits, execution timeouts, rate limiting, and trusted documents (persisted operations); disable introspection and exception details in production.
13. **Why is HTTP caching harder with GraphQL?** Most operations are POSTs to one URL with the query in the body; persisted operations sent via GET with an id restore cacheability.
14. **REST vs GraphQL vs gRPC: when to use each?** REST for public, cacheable resource APIs; GraphQL for UI-driven aggregation and many client types; gRPC for fast internal service-to-service calls and streaming.
15. **When is GraphQL a bad choice?** Simple CRUD with one client, CDN-cached public APIs, file transfer, service-to-service calls, or teams unable to invest in cost limits, DataLoaders and schema governance.
