# Filtering, Sorting & Pagination

How `GET /api/claims` lets clients ask for exactly the claims they need without downloading the whole table: query parameter design, a `ClaimQuery` record bound from the query string, conditional `IQueryable` filters, safe dynamic sorting, offset and keyset pagination, response shapes and limits.

## 1. Why the List Endpoint Needs This

`GET /api/claims` returning every row works with 7 seed claims and fails with 7 million: huge responses, slow queries, memory pressure on the server and the client. A production list endpoint should:

- **Filter** on the server (`status=Pending`), so the database does the work with indexes.
- **Sort** deterministically, so pages don't shuffle.
- **Paginate**, returning a bounded number of rows plus enough metadata to fetch the next page.
- **Cap** the page size, so no client can request 1,000,000 rows.

## 2. Query Parameter Design

The target request:

```http
GET /api/claims?status=Pending&hospitalId=1&minAmount=10000&sortBy=amount&sortDir=desc&page=1&pageSize=20
```

| Parameter | Type | Meaning | Default |
| --- | --- | --- | --- |
| `status` | `ClaimStatus?` | Exact match (`Pending`, `Approved`, `Rejected`, `Settled`) | none |
| `hospitalId` | `int?` | Claims at this hospital | none |
| `policyId` | `int?` | Claims on this policy | none |
| `minAmount`, `maxAmount` | `decimal?` | Amount range, inclusive | none |
| `fromDate`, `toDate` | `DateOnly?` | ClaimDate range, inclusive | none |
| `search` | `string?` | Free text over policy number / hospital name | none |
| `sortBy` | `string?` | `claimDate`, `amount`, `status`, `claimId` | `claimDate` |
| `sortDir` | `string?` | `asc` or `desc` | `desc` |
| `page` | `int` | 1-based page number | `1` |
| `pageSize` | `int` | Rows per page | `20`, max `100` |

Design guidelines:

- Filters are **query string** parameters on the collection resource, not separate routes (`/api/claims/pending`) and not a POST body.
- Use **camelCase** names that match the JSON property names.
- Every parameter is **optional**; absent means "no filter".
- Combine filters with **AND**. If you need OR or complex expressions, consider a dedicated search endpoint or OData/GraphQL rather than inventing a query language.
- Use ranges (`minAmount`/`maxAmount`) rather than operators inside values (`amount=gt:10000`) unless your team has a standard.
- Return `400` for invalid values (unknown `sortBy`, `pageSize=0`), not silently ignore them.

## 3. The ClaimQuery Parameters Record

One type holds every query parameter, so the signature stays small and validation lives in one place.

```csharp
namespace ClaimsApi.Dtos;

using System.ComponentModel.DataAnnotations;

public record ClaimQuery
{
    public ClaimStatus? Status { get; init; }
    public int? HospitalId { get; init; }
    public int? PolicyId { get; init; }

    [Range(0, double.MaxValue)] public decimal? MinAmount { get; init; }
    [Range(0, double.MaxValue)] public decimal? MaxAmount { get; init; }

    public DateOnly? FromDate { get; init; }
    public DateOnly? ToDate { get; init; }

    [StringLength(50)] public string? Search { get; init; }

    public string? SortBy { get; init; } = "claimDate";
    [RegularExpression("^(asc|desc)$", ErrorMessage = "sortDir must be 'asc' or 'desc'.")]
    public string? SortDir { get; init; } = "desc";

    [Range(1, int.MaxValue)] public int Page { get; init; } = 1;
    [Range(1, 100)] public int PageSize { get; init; } = 20;

    public const int MaxPageSize = 100;
}
```

A non-positional record with `init` properties and defaults works for both controllers and minimal APIs; missing parameters keep their default values. Enum binding is case-insensitive (`status=pending` works).

**Controller**

```csharp
[HttpGet]
public async Task<ActionResult<PagedResult<ClaimDto>>> GetAll([FromQuery] ClaimQuery query, CancellationToken ct)
    => Ok(await service.GetPagedAsync(query, ct));
```

With `[ApiController]`, a complex type on a GET would otherwise be inferred as body for some cases; `[FromQuery]` makes the source explicit, and the data annotations give an automatic 400 (see the Validation page).

**Minimal API**

```csharp
group.MapGet("/", async ([AsParameters] ClaimQuery query, IClaimService service, CancellationToken ct) =>
    TypedResults.Ok(await service.GetPagedAsync(query, ct)));
```

`[AsParameters]` (.NET 7+) binds each property of the type as if it were a separate parameter; simple types come from the query string by default. With .NET 10 `AddValidation()`, the annotations on `ClaimQuery` are validated too.

## 4. Building IQueryable Filters Conditionally

`IQueryable<T>` composes a query **without** running it. Add `Where` clauses only for parameters that were supplied; EF Core translates the final expression into one SQL statement.

```csharp
namespace ClaimsApi.Services;

public static class ClaimQueryExtensions
{
    public static IQueryable<Claim> ApplyFilters(this IQueryable<Claim> claims, ClaimQuery q)
    {
        if (q.Status is not null)     claims = claims.Where(c => c.Status == q.Status);
        if (q.HospitalId is not null) claims = claims.Where(c => c.HospitalId == q.HospitalId);
        if (q.PolicyId is not null)   claims = claims.Where(c => c.PolicyId == q.PolicyId);
        if (q.MinAmount is not null)  claims = claims.Where(c => c.Amount >= q.MinAmount);
        if (q.MaxAmount is not null)  claims = claims.Where(c => c.Amount <= q.MaxAmount);
        if (q.FromDate is not null)   claims = claims.Where(c => c.ClaimDate >= q.FromDate);
        if (q.ToDate is not null)     claims = claims.Where(c => c.ClaimDate <= q.ToDate);

        if (!string.IsNullOrWhiteSpace(q.Search))
        {
            var term = q.Search.Trim();
            claims = claims.Where(c => c.Policy!.PolicyNo.Contains(term)
                                    || c.Hospital!.Name.Contains(term));
        }

        return claims;
    }
}
```

A tidy alternative is a `WhereIf` helper:

```csharp
public static IQueryable<T> WhereIf<T>(this IQueryable<T> source, bool condition,
    Expression<Func<T, bool>> predicate) => condition ? source.Where(predicate) : source;

claims = claims.WhereIf(q.Status is not null, c => c.Status == q.Status)
               .WhereIf(q.HospitalId is not null, c => c.HospitalId == q.HospitalId);
```

**Avoid** the "catch-all" predicate `Where(c => q.Status == null || c.Status == q.Status)`: it works, but produces `(@p IS NULL OR Status = @p)` SQL that can get poor cached plans. Conditional `Where` calls produce clean, index-friendly SQL.

Filter **before** `ToListAsync()`. Calling `ToListAsync()` (or `AsEnumerable()`) first and then filtering loads every row into memory.

## 5. Safe Dynamic Sorting (Whitelist)

Never pass `sortBy` straight into SQL or reflection: it invites injection and errors on unknown columns. Map allowed names to expressions.

```csharp
public static class ClaimSorting
{
    private static readonly Dictionary<string, Expression<Func<Claim, object>>> Columns =
        new(StringComparer.OrdinalIgnoreCase)
        {
            ["claimId"]   = c => c.ClaimId,
            ["claimDate"] = c => c.ClaimDate,
            ["amount"]    = c => c.Amount,
            ["status"]    = c => c.Status,
        };

    public static bool IsValid(string? sortBy) => sortBy is null || Columns.ContainsKey(sortBy);

    public static IQueryable<Claim> ApplySorting(this IQueryable<Claim> claims, string? sortBy, string? sortDir)
    {
        var key = Columns.GetValueOrDefault(sortBy ?? "claimDate", Columns["claimDate"]);
        var desc = string.Equals(sortDir, "desc", StringComparison.OrdinalIgnoreCase);

        var ordered = desc ? claims.OrderByDescending(key) : claims.OrderBy(key);

        // Tie-breaker: makes the order deterministic when values repeat
        return desc ? ordered.ThenByDescending(c => c.ClaimId) : ordered.ThenBy(c => c.ClaimId);
    }
}
```

Points:

- `Expression<Func<Claim, object>>` boxes value types; EF Core handles the resulting `Convert` and still translates to `ORDER BY [c].[Amount]`. A `switch` with typed `OrderBy` calls per column avoids it if you prefer.
- **Always add a unique tie-breaker** (`ClaimId`). Without it, rows with equal amounts can appear on two pages or none, because SQL Server doesn't guarantee order for ties.
- Reject unknown columns with a 400 (validate with `ClaimSorting.IsValid` in a validator) rather than silently using the default.
- Multi-column sorting (`sortBy=status,-amount`) follows the same pattern: split, look up each, apply `OrderBy` then `ThenBy`.

## 6. Offset Pagination with Skip/Take and Total Count

```csharp
public async Task<PagedResult<ClaimDto>> GetPagedAsync(ClaimQuery q, CancellationToken ct)
{
    var pageSize = Math.Clamp(q.PageSize, 1, ClaimQuery.MaxPageSize);
    var page = Math.Max(q.Page, 1);

    var filtered = db.Claims.AsNoTracking().ApplyFilters(q);

    var totalCount = await filtered.CountAsync(ct);

    var items = await filtered
        .ApplySorting(q.SortBy, q.SortDir)
        .Skip((page - 1) * pageSize)
        .Take(pageSize)
        .Select(c => new ClaimDto(
            c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
            c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
        .ToListAsync(ct);

    return new PagedResult<ClaimDto>(items, page, pageSize, totalCount);
}
```

Generated SQL (simplified):

```sql
SELECT COUNT(*) FROM Claims AS c WHERE c.Status = @status AND c.HospitalId = @hospitalId AND c.Amount >= @minAmount;

SELECT c.ClaimId, p.PolicyNo, pt.Name, h.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status
FROM Claims AS c
JOIN Policies AS p ON c.PolicyId = p.PolicyId
JOIN Patients AS pt ON p.PatientId = pt.PatientId
JOIN Hospitals AS h ON c.HospitalId = h.HospitalId
WHERE c.Status = @status AND c.HospitalId = @hospitalId AND c.Amount >= @minAmount
ORDER BY c.Amount DESC, c.ClaimId DESC
OFFSET @skip ROWS FETCH NEXT @take ROWS ONLY;
```

Notes:

- `Skip`/`Take` must come **after** `OrderBy`; EF Core warns about paging without ordering.
- Project to the DTO with `Select` so only needed columns are read (no `Include` needed).
- The count is a second query. For very large tables, consider dropping the exact total (return `hasNextPage` by fetching `pageSize + 1` rows) or caching it.
- A page beyond the end returns an empty `items` array with 200, not 404.

## 7. The PagedResult&lt;T&gt; Response Shape

```csharp
namespace ClaimsApi.Dtos;

public sealed record PagedResult<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages => (int)Math.Ceiling(TotalCount / (double)PageSize);
    public bool HasPreviousPage => Page > 1;
    public bool HasNextPage => Page < TotalPages;
}
```

System.Text.Json serializes the computed properties too, so the body is:

```json
{
  "items": [ ... ],
  "page": 1,
  "pageSize": 20,
  "totalCount": 1,
  "totalPages": 1,
  "hasPreviousPage": false,
  "hasNextPage": false
}
```

## 8. Metadata in the Body vs Headers

| Option | Example | Pros | Cons |
| --- | --- | --- | --- |
| **Envelope in body** (`PagedResult<T>`) | `{ "items": [...], "totalCount": 7 }` | Self-describing, easy for clients and OpenAPI | Response is no longer a plain array |
| **`X-Pagination` header** | `X-Pagination: {"page":1,"pageSize":3,"totalCount":7,"totalPages":3}` | Body stays a plain array | Custom header; must be exposed via CORS; less discoverable |
| **`Link` header** (RFC 8288) | `Link: <...page=2>; rel="next", <...page=3>; rel="last"` | Standard, used by GitHub API | Clients must parse it; still need total elsewhere |

Header version in a controller:

```csharp
[HttpGet]
public async Task<ActionResult<IReadOnlyList<ClaimDto>>> GetAll([FromQuery] ClaimQuery query, CancellationToken ct)
{
    var result = await service.GetPagedAsync(query, ct);

    Response.Headers["X-Pagination"] = JsonSerializer.Serialize(
        new { result.Page, result.PageSize, result.TotalCount, result.TotalPages },
        JsonSerializerOptions.Web);

    var links = new List<string>();
    if (result.HasNextPage)
        links.Add($"<{Url.Action(nameof(GetAll), null, query with { Page = result.Page + 1 }, Request.Scheme)}>; rel=\"next\"");
    if (result.HasPreviousPage)
        links.Add($"<{Url.Action(nameof(GetAll), null, query with { Page = result.Page - 1 }, Request.Scheme)}>; rel=\"prev\"");
    if (links.Count > 0)
        Response.Headers.Link = string.Join(", ", links);

    return Ok(result.Items);
}
```

For browser clients on another origin, add `.WithExposedHeaders("X-Pagination", "Link")` to the CORS policy, or JavaScript can't read them. ClaimsApi uses the **body envelope** as its convention.

## 9. Keyset (Cursor) Pagination and Why It Scales

`OFFSET 100000 ROWS` makes SQL Server read and discard 100,000 rows before returning 20. Deep pages get slower linearly, and rows inserted or deleted between requests cause duplicates or gaps.

**Keyset pagination** remembers the sort key of the last row and asks for rows **after** it:

```sql
-- Page after the last row (ClaimDate = 2025-07-15, ClaimId = 1003), newest first
SELECT TOP (20) ...
FROM Claims
WHERE ClaimDate < '2025-07-15' OR (ClaimDate = '2025-07-15' AND ClaimId < 1003)
ORDER BY ClaimDate DESC, ClaimId DESC;
```

With an index on `(ClaimDate DESC, ClaimId DESC)`, this is a seek: page 1 and page 50,000 cost the same.

```csharp
public sealed record CursorPage<T>(IReadOnlyList<T> Items, string? NextCursor);

public async Task<CursorPage<ClaimDto>> GetPageAfterAsync(string? cursor, int pageSize, CancellationToken ct)
{
    pageSize = Math.Clamp(pageSize, 1, ClaimQuery.MaxPageSize);
    IQueryable<Claim> query = db.Claims.AsNoTracking();

    if (cursor is not null)
    {
        var (lastDate, lastId) = DecodeCursor(cursor);
        query = query.Where(c => c.ClaimDate < lastDate || (c.ClaimDate == lastDate && c.ClaimId < lastId));
    }

    var rows = await query
        .OrderByDescending(c => c.ClaimDate).ThenByDescending(c => c.ClaimId)
        .Take(pageSize + 1)                                   // one extra to detect "has more"
        .Select(c => new { c.ClaimDate, c.ClaimId, Dto = new ClaimDto(
            c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
            c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()) })
        .ToListAsync(ct);

    var hasMore = rows.Count > pageSize;
    var page = rows.Take(pageSize).ToList();
    var next = hasMore ? EncodeCursor(page[^1].ClaimDate, page[^1].ClaimId) : null;
    return new CursorPage<ClaimDto>([.. page.Select(r => r.Dto)], next);
}

static string EncodeCursor(DateOnly date, int id) =>
    Convert.ToBase64String(Encoding.UTF8.GetBytes($"{date:yyyy-MM-dd}|{id}"));

static (DateOnly, int) DecodeCursor(string cursor)
{
    var parts = Encoding.UTF8.GetString(Convert.FromBase64String(cursor)).Split('|');
    return (DateOnly.Parse(parts[0]), int.Parse(parts[1]));
}
```

The cursor is **opaque** to clients (base64), so you can change its contents later. Validate it and return 400 if it can't be decoded.

| | Offset (`page`/`pageSize`) | Keyset (cursor) |
| --- | --- | --- |
| Jump to page N | Yes | No (next/previous only) |
| Total pages | Easy (extra COUNT) | Usually not provided |
| Deep page performance | Degrades (reads and skips rows) | Constant with the right index |
| Stable under inserts/deletes | No (duplicates/gaps) | Yes |
| Sorting on arbitrary columns | Easy | Needs a unique, indexed key combination per sort |
| Good for | Admin grids, small/medium tables | Infinite scroll, feeds, exports, large tables |

## 10. Max Page Size and Other Limits

- Enforce a maximum (`[Range(1, 100)]` returns 400, or `Math.Clamp` silently caps; pick one and document it).
- Default `pageSize` should be sensible (20–50).
- Limit the length of `search` and the number of sort fields.
- Put timeouts and `CancellationToken` on queries so abandoned requests stop the database work (see the Async Programming in APIs page).
- Consider rate limiting expensive list endpoints (see the Rate Limiting page).
- Add indexes for common filters and sorts, e.g. `(Status, ClaimDate)` and `(HospitalId)`.

## 11. Searching with Contains and EF.Functions.Like

| LINQ | SQL Server translation | Notes |
| --- | --- | --- |
| `c.Policy.PolicyNo.Contains(term)` | `LIKE '%' + @term + '%'` (with escaping of `%`, `_`, `[`) | Safe; can't use an index (leading wildcard) |
| `c.Policy.PolicyNo.StartsWith(term)` | `LIKE @term + '%'` | Can use an index seek |
| `EF.Functions.Like(c.Hospital.Name, $"%{term}%")` | `LIKE @p` | You control the pattern; **escape** `%` and `_` in user input yourself |
| `EF.Functions.Contains(c.Notes, term)` | `CONTAINS(...)` | SQL Server full-text search; needs a full-text index |

```csharp
static string EscapeLike(string s) => s.Replace("[", "[[]").Replace("%", "[%]").Replace("_", "[_]");

claims = claims.Where(c => EF.Functions.Like(c.Hospital!.Name, $"%{EscapeLike(term)}%"));
```

Case sensitivity follows the column's **collation** (SQL Server default collations are case-insensitive), not C# rules. Both forms are parameterised: no SQL injection. For larger search needs (ranking, fuzzy matching), use full-text search or a search engine such as Azure AI Search or Elasticsearch.

## 12. Full Worked Example with Seed Data

The seed claims (see the Sample Database page):

| ClaimId | PolicyNo | Patient | Hospital | ClaimDate | Amount | Approved | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1001 | POL-1001 | Ravi Kumar | City Care | 2025-05-10 | 45000 | 40000 | Settled |
| 1002 | POL-1001 | Ravi Kumar | Lifeline | 2025-09-02 | 120000 | NULL | Pending |
| 1003 | POL-1002 | Sunita Shah | Lifeline | 2025-07-15 | 30000 | 30000 | Approved |
| 1004 | POL-1002 | Sunita Shah | City Care | 2025-12-01 | 85000 | 0 | Rejected |
| 1005 | POL-1003 | Arjun Mehta | Apollo Plus | 2024-03-20 | 250000 | 230000 | Settled |
| 1006 | POL-1003 | Arjun Mehta | Apollo Plus | 2024-08-11 | 60000 | 60000 | Settled |
| 1007 | POL-1004 | Kavya Nair | City Care | 2025-11-05 | 15000 | NULL | Pending |

**The target query**

```http
GET /api/claims?status=Pending&hospitalId=1&minAmount=10000&sortBy=amount&sortDir=desc&page=1&pageSize=20

HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{
  "items": [
    { "claimId": 1007, "policyNo": "POL-1004", "patientName": "Kavya Nair", "hospitalName": "City Care",
      "claimDate": "2025-11-05", "amount": 15000, "approvedAmount": null, "status": "Pending" }
  ],
  "page": 1, "pageSize": 20, "totalCount": 1, "totalPages": 1,
  "hasPreviousPage": false, "hasNextPage": false
}
```

(Claim 1002 is Pending but at Lifeline, hospital 2.)

**Sorted and paged: all claims by amount, 3 per page**

```http
GET /api/claims?sortBy=amount&sortDir=desc&page=1&pageSize=3

HTTP/1.1 200 OK

{
  "items": [
    { "claimId": 1005, "policyNo": "POL-1003", "patientName": "Arjun Mehta", "hospitalName": "Apollo Plus",
      "claimDate": "2024-03-20", "amount": 250000, "approvedAmount": 230000, "status": "Settled" },
    { "claimId": 1002, "policyNo": "POL-1001", "patientName": "Ravi Kumar", "hospitalName": "Lifeline",
      "claimDate": "2025-09-02", "amount": 120000, "approvedAmount": null, "status": "Pending" },
    { "claimId": 1004, "policyNo": "POL-1002", "patientName": "Sunita Shah", "hospitalName": "City Care",
      "claimDate": "2025-12-01", "amount": 85000, "approvedAmount": 0, "status": "Rejected" }
  ],
  "page": 1, "pageSize": 3, "totalCount": 7, "totalPages": 3,
  "hasPreviousPage": false, "hasNextPage": true
}
```

Page 2 returns 1006 (60000), 1001 (45000), 1003 (30000); page 3 returns 1007 (15000) with `hasNextPage: false`.

**Range filter**

```http
GET /api/claims?minAmount=50000&maxAmount=150000&sortBy=claimDate&sortDir=asc

HTTP/1.1 200 OK

{
  "items": [
    { "claimId": 1006, "claimDate": "2024-08-11", "amount": 60000,  "status": "Settled",  ... },
    { "claimId": 1002, "claimDate": "2025-09-02", "amount": 120000, "status": "Pending",  ... },
    { "claimId": 1004, "claimDate": "2025-12-01", "amount": 85000,  "status": "Rejected", ... }
  ],
  "page": 1, "pageSize": 20, "totalCount": 3, "totalPages": 1,
  "hasPreviousPage": false, "hasNextPage": false
}
```

**Search**

```http
GET /api/claims?search=apollo

-> claims 1006 and 1005 (newest first by default), totalCount 2
```

**Invalid input**

```http
GET /api/claims?sortBy=patientName&pageSize=500

HTTP/1.1 400 Bad Request
Content-Type: application/problem+json

{
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "SortBy": [ "sortBy must be one of: claimId, claimDate, amount, status." ],
    "PageSize": [ "The field PageSize must be between 1 and 100." ]
  }
}
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Filter, sort and paginate in the database via `IQueryable`, before `ToListAsync`.
- Bind all list parameters into one `ClaimQuery` type with `[FromQuery]` (controllers) or `[AsParameters]` (minimal APIs).
- Add `Where` clauses conditionally; avoid `x == null || ...` catch-all predicates.
- Whitelist sort columns via a dictionary; never pass client strings into SQL.
- Always add a unique tie-breaker (`ClaimId`) to the sort for stable pages.
- Offset pagination: `OrderBy` then `Skip((page-1)*size).Take(size)` plus a `CountAsync`.
- Cap `pageSize` (e.g. 100) and validate inputs with a 400.
- Keyset pagination is constant-time for deep pages and stable under inserts, but can't jump to page N.
- Expose pagination headers via CORS if you use `X-Pagination` or `Link`.

**Cheat sheet**

```csharp
// Binding
public async Task<IActionResult> GetAll([FromQuery] ClaimQuery q, CancellationToken ct) { ... }
group.MapGet("/", ([AsParameters] ClaimQuery q, IClaimService s, CancellationToken ct) => s.GetPagedAsync(q, ct));

// Filter
if (q.Status is not null) claims = claims.Where(c => c.Status == q.Status);

// Sort (whitelist + tie-breaker)
var key = Columns.GetValueOrDefault(q.SortBy ?? "claimDate", Columns["claimDate"]);
claims = (desc ? claims.OrderByDescending(key) : claims.OrderBy(key)).ThenBy(c => c.ClaimId);

// Offset page
var total = await filtered.CountAsync(ct);
var items = await sorted.Skip((page - 1) * size).Take(size).Select(c => new ClaimDto(...)).ToListAsync(ct);
return new PagedResult<ClaimDto>(items, page, size, total);

// Keyset page
query.Where(c => c.ClaimDate < lastDate || (c.ClaimDate == lastDate && c.ClaimId < lastId))
     .OrderByDescending(c => c.ClaimDate).ThenByDescending(c => c.ClaimId).Take(size + 1);

// Search
claims.Where(c => c.Hospital!.Name.Contains(term));
claims.Where(c => EF.Functions.Like(c.Hospital!.Name, $"%{EscapeLike(term)}%"));
```

**Checklist**

- [ ] Design query parameters for the claims list (filters, sort, page)
- [ ] Create `ClaimQuery` with defaults and validation attributes
- [ ] Bind it with `[FromQuery]` and with `[AsParameters]`
- [ ] Apply filters conditionally and check the generated SQL
- [ ] Implement whitelisted sorting with a tie-breaker; reject unknown columns with 400
- [ ] Return `PagedResult<T>` with total count and page flags
- [ ] Add `X-Pagination` and `Link` headers and expose them via CORS
- [ ] Implement keyset pagination with an opaque cursor
- [ ] Enforce a maximum page size
- [ ] Verify the seed-data examples: Pending at hospital 1 returns only claim 1007

**Interview questions (short answers)**

1. **Why filter in the database instead of in memory?** It uses indexes, transfers only matching rows and keeps memory bounded; filtering after `ToList` loads the whole table.
2. **How do you bind many query parameters cleanly?** A parameter object: `[FromQuery] ClaimQuery` in controllers, `[AsParameters] ClaimQuery` in minimal APIs.
3. **How do you build optional filters with EF Core?** Start from `IQueryable<T>` and add `Where` only for supplied parameters; EF Core composes one SQL query.
4. **How do you make dynamic sorting safe?** Map allowed column names to expressions (whitelist) and reject anything else; never concatenate into SQL.
5. **Why add a tie-breaker to the sort?** Without a unique final key, rows with equal values have no guaranteed order, causing duplicates or missing rows across pages.
6. **How does offset pagination work in EF Core?** `OrderBy(...).Skip((page-1)*pageSize).Take(pageSize)`, translated to `OFFSET ... FETCH NEXT ...`.
7. **What's wrong with offset pagination on large tables?** Deep pages scan and discard all skipped rows, and concurrent inserts/deletes shift rows between pages.
8. **What is keyset (cursor) pagination?** Fetching rows after the last seen sort key (`WHERE (date, id) < (lastDate, lastId)`), giving index seeks and stable pages.
9. **Downside of keyset pagination?** No random access to page N and usually no total count; each sort order needs its own key and index.
10. **Pagination metadata: body or headers?** Body envelope is simpler and self-describing; headers (`X-Pagination`, `Link`) keep the body an array but need CORS exposure.
11. **Why cap the page size?** To protect the server and database from huge responses and denial-of-service.
12. **What does `Contains` translate to on SQL Server?** `LIKE '%term%'` with escaped wildcards; it's parameterised but can't use an index seek.
13. **When use `EF.Functions.Like`?** When you need to control the LIKE pattern (e.g. prefix or custom wildcards); escape user-supplied `%`, `_` and `[`.
14. **What should a page past the end return?** 200 with an empty items array (and correct totals), not 404.
15. **Is the total count free?** No, it's a separate COUNT query; for big tables consider omitting it and using `pageSize + 1` to detect a next page.
