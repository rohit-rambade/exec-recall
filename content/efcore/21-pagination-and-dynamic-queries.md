# Pagination & Dynamic Queries

Page through results with offset (`Skip`/`Take`) and keyset (seek) pagination, wrap it in a reusable `PagedResult<T>` helper, and build filters, sorting and search dynamically from a query object without string SQL.

## 1. Offset Pagination: Skip, Take and Count

The classic "page 2 of 3" approach: skip `(page - 1) * pageSize` rows, take `pageSize`, and run a separate `COUNT` for the total.

```csharp
int page = 1, pageSize = 3;

IQueryable<Claim> query = db.Claims.AsNoTracking();

int totalCount = await query.CountAsync();                       // 7

var items = await query
    .OrderByDescending(c => c.Amount)
    .ThenBy(c => c.ClaimId)                                      // tie-breaker: unique, stable order
    .Skip((page - 1) * pageSize)
    .Take(pageSize)
    .Select(c => new { c.ClaimId, c.Amount, c.Status })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT COUNT(*) FROM Claims AS c;

SELECT c.ClaimId, c.Amount, c.Status
FROM Claims AS c
ORDER BY c.Amount DESC, c.ClaimId
OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY;     -- @p = 0, @p0 = 3
```

**All pages, page size 3, sorted by Amount descending**

```text
Page 1 (OFFSET 0): 1005 250000 Settled | 1002 120000 Pending  | 1004 85000 Rejected
Page 2 (OFFSET 3): 1006  60000 Settled | 1001  45000 Settled  | 1003 30000 Approved
Page 3 (OFFSET 6): 1007  15000 Pending
TotalCount = 7, TotalPages = 3
```

`Skip`/`Take` values are sent as parameters, so every page reuses the same cached query plan.

## 2. Why Ordering Is Required

> **Warning:** SQL tables have no inherent order. Without `ORDER BY`, the database may return rows in a different order on each execution (after an index change, a parallel plan, new data), so pages can **repeat or skip rows**.

EF Core logs a warning when you use `Skip`/`Take` without `OrderBy`:

```text
warn: The query uses a row limiting operator ('Skip'/'Take') without an 'OrderBy' operator.
      This may lead to unpredictable results.
```

SQL Server's `OFFSET ... FETCH` requires an `ORDER BY`, so EF emits a meaningless one:

```sql
SELECT c.* FROM Claims AS c ORDER BY (SELECT 1) OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY;
```

**Rules**

- Always `OrderBy` before `Skip`/`Take`.
- Make the order **unique**: if two claims had the same `Amount`, `ThenBy(c => c.ClaimId)` decides which comes first on every execution.
- With `AsSplitQuery()` and collection includes, a unique order is essential, because each split statement repeats the paging.

## 3. Keyset (Seek) Pagination

Instead of "skip N rows", remember the **last key of the previous page** and ask for rows after it. SQL can seek straight to that point in an index.

**Simple case: by ClaimId**

```csharp
int? lastId = null;   // null for the first page; the client sends back the last id it saw

var page = await db.Claims
    .AsNoTracking()
    .Where(c => lastId == null || c.ClaimId > lastId)
    .OrderBy(c => c.ClaimId)
    .Take(3)
    .Select(c => new { c.ClaimId, c.Amount })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified): page 2

```sql
SELECT TOP(@p) c.ClaimId, c.Amount
FROM Claims AS c
WHERE c.ClaimId > @lastId          -- @lastId = 1003
ORDER BY c.ClaimId;
```

```text
Page 1 (lastId = null): 1001, 1002, 1003
Page 2 (lastId = 1003): 1004, 1005, 1006
Page 3 (lastId = 1006): 1007
```

**Composite key: sorted by Amount descending, ties by ClaimId**

```csharp
// Cursor from the last row of the previous page
decimal lastAmount = 85000m; int lastClaimId = 1004;

var next = await db.Claims
    .Where(c => c.Amount < lastAmount
             || (c.Amount == lastAmount && c.ClaimId > lastClaimId))
    .OrderByDescending(c => c.Amount).ThenBy(c => c.ClaimId)
    .Take(3)
    .Select(c => new { c.ClaimId, c.Amount })
    .ToListAsync();
// 1006 60000, 1001 45000, 1003 30000   (same as offset page 2)
```

```sql
SELECT TOP(@p) c.ClaimId, c.Amount
FROM Claims AS c
WHERE c.Amount < @lastAmount OR (c.Amount = @lastAmount AND c.ClaimId > @lastClaimId)
ORDER BY c.Amount DESC, c.ClaimId;
```

Support it with an index matching the order, e.g. `CREATE INDEX IX_Claims_Amount_ClaimId ON Claims (Amount DESC, ClaimId)` (in EF: `HasIndex(c => new { c.Amount, c.ClaimId }).IsDescending(true, false)`, EF Core 7+). APIs usually return the cursor as an opaque token (Base64 of `85000|1004`).

## 4. Offset vs Keyset: Performance Comparison

| | Offset (`Skip`/`Take`) | Keyset (`Where key > last`) |
| --- | --- | --- |
| Cost of page N | Grows with N: the server reads and discards all skipped rows | Constant: index seek to the cursor |
| Page 1 of 1M rows | Fast | Fast |
| Page 50,000 of 1M rows | Slow (reads ~1M rows) | Fast |
| Jump to arbitrary page | Yes | No (next/previous only) |
| Total count / page numbers | Easy (extra `COUNT`) | Possible but usually skipped |
| Stable when rows are inserted/deleted | No: rows shift between pages (duplicates or gaps) | Yes: continues after the last seen key |
| Sort requirements | Any unique order | Order must match the cursor columns and ideally an index |
| Best for | Admin grids with page numbers, small/medium tables | Infinite scroll, feeds, APIs, exports, large tables |

The `COUNT(*)` for offset paging can itself be expensive on large filtered tables; options are caching it, showing "more than 1,000", or dropping it (return `HasNext` by fetching `pageSize + 1` rows).

## 5. A PagedResult<T> Helper and ToPagedListAsync

```csharp
public sealed record PagedResult<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages   => (int)Math.Ceiling(TotalCount / (double)PageSize);
    public bool HasPrevious => Page > 1;
    public bool HasNext     => Page < TotalPages;
}

public static class QueryablePagingExtensions
{
    public const int MaxPageSize = 100;

    public static async Task<PagedResult<T>> ToPagedListAsync<T>(
        this IQueryable<T> query, int page, int pageSize, CancellationToken ct = default)
    {
        page     = Math.Max(page, 1);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);   // never trust the client's page size

        int total = await query.CountAsync(ct);
        if (total == 0)
            return new PagedResult<T>([], page, pageSize, 0);

        var items = await query
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        return new PagedResult<T>(items, page, pageSize, total);
    }
}
```

**Usage** (order and project before paging; `Count` ignores the `OrderBy` and the projection)

```csharp
var result = await db.Claims
    .OrderByDescending(c => c.Amount).ThenBy(c => c.ClaimId)
    .Select(c => new ClaimRowDto(c.ClaimId, c.Hospital.Name, c.Amount, c.Status))
    .ToPagedListAsync(page: 2, pageSize: 3, ct);
```

```json
{
  "items": [
    { "claimId": 1006, "hospital": "Apollo Plus", "amount": 60000, "status": "Settled" },
    { "claimId": 1001, "hospital": "City Care",   "amount": 45000, "status": "Settled" },
    { "claimId": 1003, "hospital": "Lifeline",    "amount": 30000, "status": "Approved" }
  ],
  "page": 2, "pageSize": 3, "totalCount": 7, "totalPages": 3, "hasPrevious": true, "hasNext": true
}
```

```csharp
public record ClaimRowDto(int ClaimId, string Hospital, decimal Amount, ClaimStatus Status);
```

The two queries are not one snapshot: a claim inserted between `COUNT` and the page query can make the numbers off by one, which is acceptable for UI paging.

## 6. Building Filters Conditionally from a Query Object

`IQueryable<T>` is composable: each `Where` adds an `AND` to the SQL, and nothing runs until you materialize. Add a filter only when its value is supplied.

```csharp
public sealed class ClaimQuery
{
    public ClaimStatus? Status { get; init; }
    public int? HospitalId { get; init; }
    public decimal? MinAmount { get; init; }
    public decimal? MaxAmount { get; init; }
    public DateOnly? FromDate { get; init; }
    public DateOnly? ToDate { get; init; }
    public string? Search { get; init; }
    public string? SortBy { get; init; }        // "amount", "date", "hospital", "id"
    public bool Descending { get; init; }
    public int Page { get; init; } = 1;
    public int PageSize { get; init; } = 10;
}

public static IQueryable<Claim> ApplyFilters(this IQueryable<Claim> q, ClaimQuery f)
{
    if (f.Status is not null)     q = q.Where(c => c.Status == f.Status);
    if (f.HospitalId is not null) q = q.Where(c => c.HospitalId == f.HospitalId);
    if (f.MinAmount is not null)  q = q.Where(c => c.Amount >= f.MinAmount);
    if (f.MaxAmount is not null)  q = q.Where(c => c.Amount <= f.MaxAmount);
    if (f.FromDate is not null)   q = q.Where(c => c.ClaimDate >= f.FromDate);
    if (f.ToDate is not null)     q = q.Where(c => c.ClaimDate <= f.ToDate);
    if (!string.IsNullOrWhiteSpace(f.Search)) q = q.ApplySearch(f.Search);
    return q;
}
```

**Example**: `GET /claims?minAmount=40000&sortBy=date&descending=true&pageSize=3`

```csharp
var filter = new ClaimQuery { MinAmount = 40000, SortBy = "date", Descending = true, PageSize = 3 };

var result = await db.Claims.AsNoTracking()
    .ApplyFilters(filter)
    .ApplySort(filter.SortBy, filter.Descending)
    .Select(c => new { c.ClaimId, c.ClaimDate, c.Amount })
    .ToPagedListAsync(filter.Page, filter.PageSize);
```

Generated SQL (SQL Server, simplified): only the supplied filter appears

```sql
SELECT COUNT(*) FROM Claims AS c WHERE c.Amount >= @minAmount;            -- 5

SELECT c.ClaimId, c.ClaimDate, c.Amount
FROM Claims AS c
WHERE c.Amount >= @minAmount                                              -- 40000
ORDER BY c.ClaimDate DESC, c.ClaimId
OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY;
```

```text
Matching (5): 1004 2025-12-01 | 1002 2025-09-02 | 1001 2025-05-10 | 1006 2024-08-11 | 1005 2024-03-20
Page 1 of 2:  1004 85000 | 1002 120000 | 1001 45000
```

Avoid the "one big query" style `Where(c => f.Status == null || c.Status == f.Status)` for many optional filters: it works, but produces `@p IS NULL OR ...` predicates that can give poor cached plans. Conditional `Where` calls give a separate, tight query per filter combination.

## 7. Safe Dynamic Sorting

**Never** build `ORDER BY` from raw input with string SQL. Two safe options.

**Option A: whitelisted switch (simplest, fully typed)**

```csharp
public static IOrderedQueryable<Claim> ApplySort(this IQueryable<Claim> q, string? sortBy, bool desc)
{
    var ordered = (sortBy?.ToLowerInvariant()) switch
    {
        "amount"   => desc ? q.OrderByDescending(c => c.Amount)        : q.OrderBy(c => c.Amount),
        "date"     => desc ? q.OrderByDescending(c => c.ClaimDate)     : q.OrderBy(c => c.ClaimDate),
        "hospital" => desc ? q.OrderByDescending(c => c.Hospital.Name) : q.OrderBy(c => c.Hospital.Name),
        _          => desc ? q.OrderByDescending(c => c.ClaimId)       : q.OrderBy(c => c.ClaimId)
    };
    return ordered.ThenBy(c => c.ClaimId);       // unique tie-breaker
}
```

A dictionary of key selectors works too: `Dictionary<string, Expression<Func<Claim, object>>>`; EF removes the `object` conversion when translating.

**Option B: expression-based OrderBy for any whitelisted property**

```csharp
public static class DynamicOrderExtensions
{
    private static readonly HashSet<string> Allowed =
        new(StringComparer.OrdinalIgnoreCase) { "ClaimId", "Amount", "ClaimDate", "Status" };

    public static IOrderedQueryable<T> OrderByMember<T>(this IQueryable<T> source, string member, bool descending)
    {
        if (!Allowed.Contains(member))
            throw new ArgumentException($"Cannot sort by '{member}'.");

        var param  = Expression.Parameter(typeof(T), "x");
        var body   = Expression.PropertyOrField(param, member);          // x => x.Amount
        var lambda = Expression.Lambda(body, param);

        var call = Expression.Call(
            typeof(Queryable),
            descending ? nameof(Queryable.OrderByDescending) : nameof(Queryable.OrderBy),
            [typeof(T), body.Type],                                     // generic args: T, TKey
            source.Expression,
            Expression.Quote(lambda));

        return (IOrderedQueryable<T>)source.Provider.CreateQuery<T>(call);
    }
}

var byAmount = await db.Claims.OrderByMember("Amount", descending: true).ThenBy(c => c.ClaimId)
                              .Select(c => c.ClaimId).Take(3).ToListAsync();
// 1005, 1002, 1004
```

Map the client's text to the exact property name through the whitelist rather than relying on reflection's name lookup rules, so `"amount"` and `"Amount"` behave the same and nothing outside the list is reachable. Libraries such as `System.Linq.Dynamic.Core` offer string-based `OrderBy("Amount desc")`; still validate input against a whitelist.

## 8. PredicateBuilder-Style And/Or Composition

Chained `Where` calls only give `AND`. For `OR` across optional conditions, combine expressions. Both lambdas have their own parameter, so replace one with the other before combining.

```csharp
public static class PredicateBuilder
{
    public static Expression<Func<T, bool>> True<T>()  => _ => true;
    public static Expression<Func<T, bool>> False<T>() => _ => false;

    public static Expression<Func<T, bool>> And<T>(this Expression<Func<T, bool>> left, Expression<Func<T, bool>> right)
        => Combine(left, right, Expression.AndAlso);

    public static Expression<Func<T, bool>> Or<T>(this Expression<Func<T, bool>> left, Expression<Func<T, bool>> right)
        => Combine(left, right, Expression.OrElse);

    private static Expression<Func<T, bool>> Combine<T>(
        Expression<Func<T, bool>> left, Expression<Func<T, bool>> right,
        Func<Expression, Expression, BinaryExpression> merge)
    {
        var param = left.Parameters[0];
        var rightBody = new ReplaceParameter(right.Parameters[0], param).Visit(right.Body)!;
        return Expression.Lambda<Func<T, bool>>(merge(left.Body, rightBody), param);
    }

    private sealed class ReplaceParameter(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
    {
        protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : node;
    }
}
```

**Usage: pending claims OR claims above 100,000**

```csharp
var predicate = PredicateBuilder.False<Claim>();
if (includePending) predicate = predicate.Or(c => c.Status == ClaimStatus.Pending);
if (minHigh is not null) predicate = predicate.Or(c => c.Amount > minHigh);    // minHigh = 100000

var ids = await db.Claims.Where(predicate).OrderBy(c => c.ClaimId).Select(c => c.ClaimId).ToListAsync();
// 1002 (pending and high), 1005 (high), 1007 (pending)
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId
FROM Claims AS c
WHERE c.Status = 'Pending' OR c.Amount > @minHigh
ORDER BY c.ClaimId;
```

EF Core simplifies the leading `0 = 1 OR ...` from `False<T>()` away. Start `Or` chains from `False` and `And` chains from `True`. Don't use `Expression.Invoke` to combine: EF Core handles it in many cases, but the parameter-replacement approach always gives a clean single lambda (LINQKit's `PredicateBuilder` + `AsExpandable()` is the library equivalent).

## 9. Specification Pattern (Brief)

A specification packages a filter (and optionally includes, ordering and paging) as a named, reusable, testable object:

```csharp
public sealed class PendingClaimsAtHospitalSpec(int hospitalId) : Specification<Claim>
{
    public override Expression<Func<Claim, bool>> Criteria =>
        c => c.Status == ClaimStatus.Pending && c.HospitalId == hospitalId;
}

var claims = await db.Claims.Where(new PendingClaimsAtHospitalSpec(1).Criteria).ToListAsync();   // 1007
```

Specifications combine with the `And`/`Or` helpers above and pair naturally with a generic repository. The full pattern (base class, evaluator, `Ardalis.Specification`) and whether you need it at all are covered on the Repository, Unit of Work & Clean Architecture with EF Core page.

## 10. Search Across Columns

One search box, several columns, joined with `OR`. `string.Contains` translates to `LIKE` with wildcards escaped.

```csharp
public static IQueryable<Claim> ApplySearch(this IQueryable<Claim> q, string term)
{
    term = term.Trim();
    return q.Where(c =>
        c.Policy.PolicyNo.Contains(term) ||
        c.Policy.Patient.Name.Contains(term) ||
        c.Hospital.Name.Contains(term));
}

var life = await db.Claims.ApplySearch("life").Select(c => c.ClaimId).ToListAsync();   // 1002, 1003 (Lifeline)
var ravi = await db.Claims.ApplySearch("ravi").Select(c => c.ClaimId).ToListAsync();   // 1001, 1002 (Ravi Kumar)
var pol  = await db.Claims.ApplySearch("1003").Select(c => c.ClaimId).ToListAsync();   // 1005, 1006 (POL-1003)
```

Generated SQL (SQL Server, simplified)

```sql
-- @term = '%life%' (wildcards in the user's text are escaped)
SELECT c.ClaimId
FROM Claims AS c
INNER JOIN Policies  AS p  ON c.PolicyId   = p.PolicyId
INNER JOIN Patients  AS p0 ON p.PatientId  = p0.PatientId
INNER JOIN Hospitals AS h  ON c.HospitalId = h.HospitalId
WHERE p.PolicyNo LIKE @term ESCAPE N'\' OR p0.Name LIKE @term ESCAPE N'\' OR h.Name LIKE @term ESCAPE N'\';
```

Points:

- Case sensitivity follows the column collation (SQL Server's default `CI` collation makes "life" match "Lifeline").
- A leading `%` can't use a B-tree index; on big tables use `StartsWith` (`LIKE 'x%'`, sargable), full-text search (`EF.Functions.Contains`), or a dedicated search engine.
- Split multi-word input and `AND` the terms if each word must match somewhere.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Offset paging = `OrderBy` + `Skip((page-1)*size)` + `Take(size)` -> `OFFSET ... FETCH`; total via a separate `COUNT`.
- Always order by a unique key combination before paging; otherwise pages repeat or skip rows and EF warns.
- Keyset paging filters on the last seen key (`ClaimId > last`), costs the same for every page and is stable under inserts, but can't jump to page N.
- Clamp page size on the server; never trust the client.
- Build dynamic queries by conditionally adding `Where` to an `IQueryable`; nothing executes until materialized.
- Dynamic sorting: whitelist via `switch` or validated expression trees, never string SQL.
- Combine predicates with `Or`/`And` by replacing lambda parameters, not with string building.
- Multi-column search is `OR` of `Contains` -> `LIKE '%term%'`; leading wildcards can't use indexes.

**Cheat sheet**

```csharp
q.OrderByDescending(c => c.Amount).ThenBy(c => c.ClaimId).Skip((page - 1) * size).Take(size);   // offset
q.Where(c => c.ClaimId > lastId).OrderBy(c => c.ClaimId).Take(size);                            // keyset
q.Where(c => c.Amount < a || (c.Amount == a && c.ClaimId > id))
 .OrderByDescending(c => c.Amount).ThenBy(c => c.ClaimId).Take(size);                           // composite keyset
await q.ToPagedListAsync(page, pageSize, ct);                                                   // helper
if (f.Status is not null) q = q.Where(c => c.Status == f.Status);                               // conditional filter
q = sortBy switch { "amount" => q.OrderBy(c => c.Amount), _ => q.OrderBy(c => c.ClaimId) };     // safe sort
var p = PredicateBuilder.False<Claim>().Or(c => c.Status == ClaimStatus.Pending).Or(c => c.Amount > 100000);
q.Where(c => c.Hospital.Name.Contains(term) || c.Policy.Patient.Name.Contains(term));          // search
```

**Checklist**

- [ ] Write offset paging and read the `OFFSET ... FETCH` SQL
- [ ] Explain why a unique `OrderBy` is required and what EF emits without one
- [ ] Write keyset paging on `ClaimId` and on `(Amount DESC, ClaimId)`
- [ ] Compare offset and keyset for deep pages and changing data
- [ ] Implement `PagedResult<T>` and `ToPagedListAsync` with page size clamping
- [ ] Build filters from a `ClaimQuery` object with conditional `Where`
- [ ] Implement safe dynamic sorting two ways
- [ ] Combine predicates with `Or` using parameter replacement
- [ ] Write a multi-column search and explain its index limits

**Interview questions (short answers)**

1. **How does EF Core translate `Skip`/`Take` on SQL Server?** `ORDER BY ... OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY`.
2. **Why must you order before paging?** Without a deterministic order the database can return rows in any order, so pages overlap or miss rows.
3. **What does EF do if you page without `OrderBy`?** Logs a warning and emits `ORDER BY (SELECT 1)`.
4. **What is keyset pagination?** Fetching rows after the last seen key (`WHERE key > @last`) instead of skipping a count of rows.
5. **Why is keyset faster for deep pages?** It seeks directly in an index; offset must read and discard all skipped rows.
6. **Downside of keyset pagination?** No jumping to an arbitrary page and the sort must match the cursor columns.
7. **How do you get the total count?** A separate `CountAsync()` on the filtered query before applying `Skip`/`Take`.
8. **How do you build optional filters?** Start with `IQueryable<T>` and add `Where` only for supplied values; each becomes an `AND`.
9. **How do you sort by a client-supplied column safely?** Map the name through a whitelist (`switch` or dictionary) or validated expression trees; never concatenate SQL.
10. **How do you OR together optional conditions?** Combine `Expression<Func<T,bool>>` lambdas with a parameter-replacing visitor (PredicateBuilder / LINQKit).
11. **What is the specification pattern?** An object that encapsulates query criteria (and includes/order) so it can be named, reused and tested.
12. **What does `string.Contains` translate to?** `LIKE '%term%'` with wildcard escaping; it can't use a normal index seek.
13. **Why clamp page size?** A client asking for 1,000,000 rows per page could overload the database and the API.
