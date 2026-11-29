# Job Board with GraphQL Search

A job board where employers post jobs and candidates search, apply and save searches that alert them when new matching jobs appear. It is a good advanced project because search screens are where GraphQL shines (clients ask for exactly the fields and filters they need) and where its pitfalls (N+1 queries, expensive queries) show up first.

| | |
| --- | --- |
| **Level** | Advanced |
| **Time** | 3–4 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core, Hot Chocolate (v14/v15), EF Core 10, SQL Server 2022 full-text search, JWT, Banana Cake Pop / Nitro IDE |
| **You'll practise** | GraphQL schema design, filtering/sorting/paging with projections, DataLoaders, subscriptions, full-text search, file upload, role-based authorization, query cost limits |

## 1. What You'll Build

- A GraphQL endpoint at `/graphql` with queries for jobs, companies and applications; mutations for posting jobs, applying and saving searches; and a subscription that pushes newly posted jobs matching a candidate's saved search.
- Keyword search over job titles and descriptions using a SQL Server full-text index (with a `LIKE` fallback for LocalDB or containers without full-text installed).
- Resume upload (PDF/DOCX) stored on disk or Blob Storage.
- Two roles: **Employer** (manages their company's postings and reviews applicants) and **Candidate** (searches, applies, saves searches).
- A small REST endpoint (`GET /api/jobs`) returning the same search results, so you can compare request shapes, payload sizes and caching between REST and GraphQL in your README.

Hot Chocolate's API surface has changed noticeably between major versions (v13 → v14 → v15). The snippets below assume v14/v15 conventions; check the ChilliCream docs for the version you install and adjust attribute or method names where needed. The "GraphQL with Hot Chocolate" page covers the fundamentals.

```text
JobBoard/
├─ JobBoard.Api/
│  ├─ Program.cs
│  ├─ Data/JobBoardDbContext.cs, Configurations/, Migrations/
│  ├─ Domain/Company.cs, Job.cs, Candidate.cs, Application.cs, SavedSearch.cs
│  ├─ GraphQL/Queries/, Mutations/, Subscriptions/, Types/, DataLoaders/
│  ├─ Search/IJobSearch.cs, FullTextJobSearch.cs, LikeJobSearch.cs
│  ├─ Rest/JobEndpoints.cs
│  └─ Storage/IResumeStore.cs
└─ JobBoard.Tests/
```

## 2. Features

**Must have**

- Companies with employer users; job postings with title, description, location, remote flag, salary range, employment type, tags, posted/closing dates and status (`Draft`, `Open`, `Closed`).
- Candidate profiles with skills and resume.
- `jobs` query with cursor paging, filtering (location, remote, salary, type, tags), sorting and projections.
- `searchJobs(text: ...)` using full-text search, combinable with the same filters.
- Mutations: `createJob`, `publishJob`, `closeJob`, `applyToJob`, `updateApplicationStatus`, `saveSearch`, `deleteSavedSearch`.
- DataLoaders for company, applications count and tags so nested queries do not cause N+1 SQL.
- Subscription `onJobPostedForSavedSearch(savedSearchId)` delivering matching new jobs.
- JWT authentication; field- and resolver-level authorization by role and ownership (employers see applicants only for their own jobs).
- Query depth and cost limits.
- REST `GET /api/jobs` for comparison.

**Nice to have**

- Faceted counts (jobs per location/type) for a search sidebar.
- Persisted (trusted) queries for the front end.
- Email digest of saved-search matches through a background service.
- Elasticsearch/OpenSearch or Azure AI Search as the search engine.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Schema, resolvers, filtering, DataLoaders, subscriptions | GraphQL with Hot Chocolate |
| EF Core model, `IQueryable` composition | Entity Framework Core with SQL Server, EF Core in Depth, LINQ |
| REST comparison endpoint and paging | Filtering, Sorting & Pagination, Minimal APIs |
| Full-text and supporting indexes | Indexes, Normalization & Database Design |
| Roles and ownership checks | Authentication with JWT, Authorization |
| Input validation | Validation, Error Handling |
| Resume upload | Real-Time & Files, File I/O & Serialization |
| Protecting the endpoint | Rate Limiting, API Security Essentials |
| Saved-search digests | Background Services |
| Tests | Testing Web APIs |

## 4. Data Model

```mermaid
erDiagram
    COMPANY ||--o{ EMPLOYER_USER : employs
    COMPANY ||--o{ JOB : posts
    JOB ||--o{ JOB_TAG : tagged
    TAG ||--o{ JOB_TAG : labels
    CANDIDATE ||--o{ APPLICATION : submits
    JOB ||--o{ APPLICATION : receives
    CANDIDATE ||--o{ SAVED_SEARCH : keeps
    CANDIDATE ||--o| RESUME : uploads
```

```csharp
namespace JobBoard.Api.Domain;

public enum JobStatus { Draft, Open, Closed }
public enum EmploymentType { FullTime, PartTime, Contract, Internship }
public enum ApplicationStatus { Submitted, Shortlisted, Interviewing, Offered, Rejected, Withdrawn }

public sealed class Company
{
    public int Id { get; init; }
    public required string Name { get; set; }
    public string? Website { get; set; }
    public List<Job> Jobs { get; } = [];
}

public sealed class Job
{
    public int Id { get; init; }
    public int CompanyId { get; init; }
    public Company Company { get; set; } = null!;
    public required string Title { get; set; }
    public required string Description { get; set; }
    public required string Location { get; set; }
    public bool IsRemote { get; set; }
    public decimal? SalaryMin { get; set; }
    public decimal? SalaryMax { get; set; }
    public EmploymentType Type { get; set; }
    public JobStatus Status { get; set; } = JobStatus.Draft;
    public DateTimeOffset? PostedAt { get; set; }
    public DateOnly? ClosingDate { get; set; }
    public List<Tag> Tags { get; } = [];
    public List<Application> Applications { get; } = [];
}

public sealed record Tag(int Id, string Name);

public sealed class Application
{
    public int Id { get; init; }
    public int JobId { get; init; }
    public int CandidateId { get; init; }
    public ApplicationStatus Status { get; set; } = ApplicationStatus.Submitted;
    public string? CoverLetter { get; set; }
    public DateTimeOffset AppliedAt { get; init; }
}

public sealed class SavedSearch
{
    public int Id { get; init; }
    public int CandidateId { get; init; }
    public required string Name { get; set; }
    public string? Text { get; set; }
    public string? Location { get; set; }
    public bool? RemoteOnly { get; set; }
    public decimal? MinSalary { get; set; }
    public bool AlertsEnabled { get; set; } = true;
}
```

Constraints worth adding: unique `(JobId, CandidateId)` on applications (one application per job), check constraint `SalaryMin <= SalaryMax`, and indexes on `(Status, PostedAt DESC)` and `(Location)`.

## 5. API Operations

| Kind | Operation | Role | Notes |
| --- | --- | --- | --- |
| Query | `jobs(first, after, where, order)` | Anyone | Paging, filtering, sorting, projection |
| Query | `searchJobs(text, first, after, where)` | Anyone | Full-text, ranked |
| Query | `jobById(id)` / `companyById(id)` | Anyone | Via DataLoader |
| Query | `myApplications` | Candidate | |
| Query | `job { applications }` | Employer (owner) | Field-level authorization |
| Mutation | `createJob(input)`, `publishJob(id)`, `closeJob(id)` | Employer (owner) | Publish triggers subscription event |
| Mutation | `applyToJob(input)` | Candidate | Duplicate → typed error |
| Mutation | `updateApplicationStatus(input)` | Employer (owner) | |
| Mutation | `saveSearch(input)`, `deleteSavedSearch(id)` | Candidate | |
| Subscription | `onJobPostedForSavedSearch(savedSearchId)` | Candidate (owner) | WebSocket |
| REST | `POST /api/candidates/me/resume` | Candidate | Multipart upload |
| REST | `GET /api/jobs?q=&location=&remote=&page=` | Anyone | Comparison endpoint |

Example query a front end would send:

```text
query Search($text: String!, $after: String) {
  searchJobs(text: $text, first: 20, after: $after,
             where: { isRemote: { eq: true }, salaryMin: { gte: 50000 } }) {
    nodes { id title location salaryMin salaryMax company { name } tags { name } }
    pageInfo { hasNextPage endCursor }
  }
}
```

## 6. Step-by-Step Build Plan

### Milestone 1: Data and seed

Model the entities, migrate, and seed about 20 companies and 500 jobs (a generator with Bogus makes realistic text so search has something to find).

**Done when** the database has data and the unique and check constraints are in place.

### Milestone 2: Basic schema with paging, filtering, sorting and projections

```csharp
builder.Services.AddDbContextPool<JobBoardDbContext>(o => o.UseSqlServer(cs));

builder.Services
    .AddGraphQLServer()
    .AddQueryType()                       // v14+: types annotated with [QueryType] are merged in
    .AddMutationType()
    .AddSubscriptionType()
    .AddTypes()                           // source-generated registration (HotChocolate.Types.Analyzers)
    .AddProjections()
    .AddFiltering()
    .AddSorting()
    .AddAuthorization()
    .AddMutationConventions()
    .AddInMemorySubscriptions()
    .RegisterDbContextFactory<JobBoardDbContext>();   // v14+ name; older versions used RegisterDbContext<T>(DbContextKind.Pooled)

app.MapGraphQL();
```

```csharp
[QueryType]
public static class JobQueries
{
    [UsePaging(MaxPageSize = 50, IncludeTotalCount = true)]
    [UseProjection]
    [UseFiltering]
    [UseSorting]
    public static IQueryable<Job> GetJobs(JobBoardDbContext db) =>
        db.Jobs.AsNoTracking().Where(j => j.Status == JobStatus.Open);
}
```

The middleware order matters: paging, then projection, then filtering, then sorting (outermost first). Restrict what clients can filter on with a custom `FilterInputType<Job>` that ignores fields such as `Description` (filtering on a large text column with `contains` is a cheap denial-of-service).

**Done when** the IDE (Nitro, formerly Banana Cake Pop, served at `/graphql`) runs a filtered, sorted, paged query and the logged SQL selects only the requested columns.

### Milestone 3: DataLoaders and the N+1 problem

Run a query that returns 50 jobs with `company { name }` without projection on that field (for example from `searchJobs`, which returns a list built from raw SQL). Look at the SQL log: one query for jobs, then one per company. Fix it with a batch DataLoader. In v14+, a static method marked `[DataLoader]` is turned into a DataLoader by the source generator:

```csharp
public static class CompanyDataLoaders
{
    [DataLoader]
    public static async Task<IReadOnlyDictionary<int, Company>> GetCompanyByIdAsync(
        IReadOnlyList<int> ids, JobBoardDbContext db, CancellationToken ct) =>
        await db.Companies.AsNoTracking().Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, ct);
}

[ExtendObjectType<Job>]   // v15 also offers [ObjectType<Job>] partial classes
public static class JobExtensions
{
    public static Task<Company> GetCompanyAsync([Parent] Job job, ICompanyByIdDataLoader loader, CancellationToken ct) =>
        loader.LoadRequiredAsync(job.CompanyId, ct);
}
```

Write a similar group DataLoader for tags (`ILookup<int, Tag>` keyed by job id) and a batch one for application counts.

**Done when** the same query runs as three SQL statements regardless of page size.

### Milestone 4: Full-text search

Create the full-text catalog and index (SQL Server feature; LocalDB does not support it, and the Linux container needs the full-text package installed):

```sql
CREATE FULLTEXT CATALOG JobsCatalog AS DEFAULT;
CREATE FULLTEXT INDEX ON dbo.Jobs (Title LANGUAGE 1033, Description LANGUAGE 1033)
    KEY INDEX PK_Jobs ON JobsCatalog WITH CHANGE_TRACKING AUTO;

-- ranked search
SELECT j.Id, ft.[RANK]
FROM   FREETEXTTABLE(dbo.Jobs, (Title, Description), @text) AS ft
JOIN   dbo.Jobs j ON j.Id = ft.[KEY]
WHERE  j.Status = 1
ORDER BY ft.[RANK] DESC;
```

Put the search behind an interface with two implementations, selected by configuration:

```csharp
public interface IJobSearch
{
    IQueryable<Job> Search(string text);
}

public sealed class FullTextJobSearch(JobBoardDbContext db) : IJobSearch
{
    public IQueryable<Job> Search(string text) =>   // BUG on purpose: see the note below
        db.Jobs.Where(j => j.Status == JobStatus.Open &&
                           EF.Functions.FreeText(j.Title, text) || EF.Functions.FreeText(j.Description, text));
}

public sealed class LikeJobSearch(JobBoardDbContext db) : IJobSearch
{
    public IQueryable<Job> Search(string text) =>
        db.Jobs.Where(j => j.Status == JobStatus.Open &&
                           (EF.Functions.Like(j.Title, $"%{text}%") || EF.Functions.Like(j.Description, $"%{text}%")));
}
```

There is a deliberate bug in `FullTextJobSearch` above: operator precedence lets closed jobs through when the description matches. Add parentheses, and write a test that would have caught it. Returning `IQueryable<Job>` lets `searchJobs` reuse the paging/filtering/projection middleware. `EF.Functions.FreeText` does not expose `RANK`; for ranked ordering use `FREETEXTTABLE` through `FromSql` and join, or order by `PostedAt` and accept unranked results. Escape `%` and `_` in the `LIKE` fallback.

**Done when** searching "senior backend .NET" returns sensible results from both implementations and the operator-precedence test passes.

### Milestone 5: Mutations, errors and authorization

With mutation conventions, a mutation returns a payload with either data or typed errors:

```csharp
[MutationType]
public static class ApplicationMutations
{
    [Authorize(Roles = ["Candidate"])]
    [Error<AlreadyAppliedException>]
    [Error<JobNotOpenException>]
    public static async Task<Application> ApplyToJobAsync(
        int jobId, string? coverLetter, ClaimsPrincipal user, JobBoardDbContext db,
        TimeProvider clock, CancellationToken ct)
    {
        var job = await db.Jobs.FindAsync([jobId], ct) ?? throw new JobNotOpenException(jobId);
        if (job.Status != JobStatus.Open) throw new JobNotOpenException(jobId);

        var app = new Application { JobId = jobId, CandidateId = user.GetCandidateId(), CoverLetter = coverLetter, AppliedAt = clock.GetUtcNow() };
        db.Applications.Add(app);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation()) { throw new AlreadyAppliedException(jobId); }
        return app;
    }
}
```

Use `HotChocolate.Authorization.AuthorizeAttribute` (not the ASP.NET Core one) on resolvers and fields. Role checks are not enough for ownership: in `job.applications`, check that the caller's company owns the job, or apply a policy that receives the resolver context.

**Done when** a candidate cannot read applications, an employer cannot read another company's applicants, and duplicate applications return a typed `AlreadyAppliedError` instead of a generic error.

### Milestone 6: Subscriptions for saved searches

When a job is published, publish an event to a topic per saved search that matches. Matching runs in the mutation (or in a background service for scale):

```csharp
// in PublishJob mutation, after SaveChanges
foreach (var s in await savedSearches.FindMatchesAsync(job, ct))
    await sender.SendAsync($"saved-search:{s.Id}", job.Id, ct);

[SubscriptionType]
public static class JobSubscriptions
{
    [Subscribe(With = nameof(SubscribeToSavedSearchAsync))]
    public static Task<Job> OnJobPostedForSavedSearchAsync(int savedSearchId, [EventMessage] int jobId,
        IJobByIdDataLoader jobs, CancellationToken ct) => jobs.LoadRequiredAsync(jobId, ct);

    public static async ValueTask<ISourceStream<int>> SubscribeToSavedSearchAsync(
        int savedSearchId, ClaimsPrincipal user, ITopicEventReceiver receiver, SavedSearchAccess access, CancellationToken ct)
    {
        await access.EnsureOwnerAsync(savedSearchId, user, ct);
        return await receiver.SubscribeAsync<int>($"saved-search:{savedSearchId}", ct);
    }
}
```

Enable WebSockets (`app.UseWebSockets()`). Authenticate the WebSocket connection by reading the token from the `connection_init` payload with a socket interceptor, since browsers cannot send headers on WebSocket upgrade. For more than one server, replace in-memory subscriptions with the Redis provider.

**Done when** a candidate subscribed in the IDE receives a job a few moments after an employer publishes a matching one.

### Milestone 7: Resume upload, limits and the REST comparison

Upload resumes through a REST endpoint (`multipart/form-data`) with size and content-type checks; Hot Chocolate also supports the GraphQL multipart spec (`IFile` with the `Upload` scalar), and you can mention both in the README. Store files under generated names, never under the client's file name.

Protect the endpoint:

- Max page size on every connection (done in Milestone 2).
- Execution depth limit (`AddMaxExecutionDepthRule(10)`).
- Cost analysis: v14+ implements the IBM cost specification and enforces default limits; tune them with `ModifyCostOptions(o => { o.MaxFieldCost = 2_000; o.MaxTypeCost = 2_000; })` and annotate expensive resolvers with `[Cost(...)]`.
- Turn off introspection in production for anonymous users if your threat model wants it, and use persisted queries for the real front end.
- An ASP.NET Core rate limiter on `/graphql`.

Add `GET /api/jobs?q=&location=&remote=&page=` with a fixed response DTO and HTTP output caching.

**Done when** a deeply nested query is rejected with a cost or depth error, and you have measured payload sizes for the same screen via GraphQL and REST.

## 7. Stretch Goals

- Move search to Elasticsearch/OpenSearch or Azure AI Search, kept in sync by an outbox and background indexer; add facets and typo tolerance.
- Schema stitching or Fusion (Hot Chocolate's federation) with a separate Companies service.
- Relay-style global object identification (`node(id:)`) and a React/Relay or Strawberry Shake (.NET GraphQL client) front end.
- Resume parsing to extract skills, then "jobs matching my resume".
- Persisted query store with automatic persisted queries in production only.
- Recommendation query: "candidates who applied here also applied to".

## 8. Testing & Deployment

- **Schema snapshot test:** build the executor and snapshot `schema.Print()` (with Snapshooter or Verify) so accidental breaking changes fail CI.
- **Resolver tests:** execute queries against `IRequestExecutor` with a SQL Server test container and assert JSON results, including authorization errors.
- **N+1 regression test:** count SQL commands with an EF Core interceptor during a nested query and assert an upper bound.
- **Search tests:** both search implementations against the same fixture, including the closed-job case.
- **Subscription test:** execute a subscription request, trigger a publish, read the first event from the response stream.
- **Deployment:** Docker image plus Azure SQL (which supports full-text search) on App Service or Container Apps; enable WebSockets for subscriptions.

## 9. Show It Off

- README with sample queries, a screenshot of Nitro running a search, and the SQL before and after DataLoaders.
- A REST vs GraphQL table for the search screen: number of requests, bytes transferred, caching behaviour.
- A GIF of a saved-search subscription firing when an employer publishes a job.

Interview talking points:

1. How DataLoaders batch per request and why they fix N+1 that projections alone do not cover.
2. Why GraphQL needs cost and depth limits and how you chose the numbers.
3. Field-level authorization and ownership checks in a schema where any field can be reached by many paths.
4. Full-text search versus `LIKE '%x%'` (index use, ranking, stemming), and when you would move to a search engine.
5. When you would still pick REST: simple CRUD, HTTP caching, file uploads, public APIs.

## 10. Checklist

- [ ] Entities, constraints and a realistic seed of 500+ jobs
- [ ] Hot Chocolate server with paging, projections, filtering and sorting
- [ ] Restricted filter input types and max page size
- [ ] DataLoaders for company, tags and application counts with SQL count verified
- [ ] Full-text index and `LIKE` fallback behind `IJobSearch`
- [ ] Mutations with typed errors via mutation conventions
- [ ] JWT auth with role and ownership checks on fields
- [ ] Saved searches and the matching subscription over WebSockets
- [ ] Resume upload with validation
- [ ] Depth and cost limits plus rate limiting
- [ ] REST comparison endpoint with output caching
- [ ] Schema snapshot, resolver and N+1 tests
- [ ] README with REST vs GraphQL comparison
