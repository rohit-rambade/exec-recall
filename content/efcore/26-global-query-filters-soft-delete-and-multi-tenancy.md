# Global Query Filters, Soft Delete & Multi-Tenancy

Global query filters add a `WHERE` predicate to every query for an entity type. This page uses them for soft delete (with an interceptor that turns deletes into updates) and multi-tenancy (filtering by `TenantId` from the current request), covers bypassing filters, the required-navigation pitfall, applying filters to many entities at once, EF Core 10 named filters, indexing, and alternatives such as SQL Server row-level security.

## 1. HasQueryFilter Basics

A filter is a LINQ predicate configured once in `OnModelCreating`. EF adds it to every query that touches the entity: direct `DbSet` queries, `Include`s, navigations in projections, `Find`, and the `Where` of `ExecuteUpdate`/`ExecuteDelete`.

```csharp
modelBuilder.Entity<Hospital>()
    .HasQueryFilter(h => h.City != "Delhi");    // toy example: hide Delhi hospitals

var hospitals = await db.Hospitals.OrderBy(h => h.HospitalId).Select(h => h.Name).ToListAsync();
```

Generated SQL (SQL Server, simplified):

```sql
SELECT [h].[Name]
FROM [Hospitals] AS [h]
WHERE [h].[City] <> 'Delhi'
ORDER BY [h].[HospitalId];
```

```text
City Care
Lifeline
Sunrise
```

(Apollo Plus is in Delhi and filtered out.) Real uses are soft delete and tenant isolation, below.

Rules:

- Filters are defined on the **root** entity type of an inheritance hierarchy only.
- Before EF Core 10 there is **one** filter per entity type; calling `HasQueryFilter` twice replaces the first (combine conditions with `&&`). EF Core 10 adds named filters (section 7).
- Filters are applied to `FromSql` entity queries (EF wraps your SQL as a subquery and adds the predicate), but not to `ExecuteSql`, `SqlQuery<T>` over unmapped types, or Dapper.

## 2. Soft Delete

Business data like claims is rarely physically deleted: auditors need history, and a mistaken delete must be recoverable. Soft delete marks the row instead.

```csharp
public interface ISoftDeletable
{
    bool IsDeleted { get; set; }
    DateTime? DeletedAtUtc { get; set; }
}

public class Claim : ISoftDeletable
{
    // ...existing properties
    public bool IsDeleted { get; set; }
    public DateTime? DeletedAtUtc { get; set; }
}

// ClaimConfiguration
b.Property(c => c.IsDeleted).HasDefaultValue(false);
b.HasQueryFilter(c => !c.IsDeleted);
```

```sql
-- migration (simplified)
ALTER TABLE [Claims] ADD [IsDeleted] bit NOT NULL DEFAULT CAST(0 AS bit);
ALTER TABLE [Claims] ADD [DeletedAtUtc] datetime2 NULL;
```

### Turning deletes into updates with an interceptor

Application code keeps calling `Remove`; a `SaveChangesInterceptor` rewrites the state before SQL is generated.

```csharp
public sealed class SoftDeleteInterceptor(TimeProvider clock) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    {
        if (eventData.Context is not null)
            ConvertDeletes(eventData.Context);
        return base.SavingChangesAsync(eventData, result, ct);
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        if (eventData.Context is not null)
            ConvertDeletes(eventData.Context);
        return base.SavingChanges(eventData, result);
    }

    private void ConvertDeletes(DbContext context)
    {
        foreach (var entry in context.ChangeTracker.Entries<ISoftDeletable>())
        {
            if (entry.State != EntityState.Deleted) continue;
            entry.State = EntityState.Modified;          // UPDATE instead of DELETE
            entry.Entity.IsDeleted = true;
            entry.Entity.DeletedAtUtc = clock.GetUtcNow().UtcDateTime;
        }
    }
}
```

```csharp
services.AddSingleton(TimeProvider.System);
services.AddSingleton<SoftDeleteInterceptor>();
services.AddDbContext<ClaimsDbContext>((sp, o) => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .AddInterceptors(sp.GetRequiredService<SoftDeleteInterceptor>()));
```

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1004);   // Rejected claim
db.Claims.Remove(claim);
await db.SaveChangesAsync();

var count = await db.Claims.CountAsync();                           // 6 (was 7)
```

```sql
UPDATE [Claims] SET [DeletedAtUtc] = @p0, [IsDeleted] = @p1 WHERE [ClaimId] = @p2;   -- not DELETE

SELECT COUNT(*) FROM [Claims] AS [c] WHERE [c].[IsDeleted] = CAST(0 AS bit);          -- 6
```

Setting the state to `Modified` marks **all** properties modified, so the `UPDATE` may list every column; that is harmless here. If you prefer a minimal update, set `entry.State = EntityState.Unchanged` and then mark only `IsDeleted`/`DeletedAtUtc` as modified.

**Alternative: override `SaveChanges`** in `ClaimsDbContext` and call the same `ConvertDeletes` before `base.SaveChangesAsync`. The interceptor keeps the context clean and is reusable across contexts; the override is simpler to discover. Either way:

- Cascade deletes of tracked dependents happen *before* `SavingChanges` runs, so dependents that are `ISoftDeletable` are converted too; those that are not are really deleted.
- `ExecuteDeleteAsync` bypasses both mechanisms and hard-deletes. Use `ExecuteUpdateAsync(s => s.SetProperty(c => c.IsDeleted, true))` for bulk soft deletes.
- Unique indexes must account for deleted rows (filtered index, section 9), or you cannot re-create a "deleted" policy number.

## 3. IgnoreQueryFilters

Admin screens, restores and reports need deleted rows.

```csharp
var all = await db.Claims.IgnoreQueryFilters().CountAsync();        // 7

var deleted = await db.Claims
    .IgnoreQueryFilters()
    .Where(c => c.IsDeleted)
    .Select(c => new { c.ClaimId, c.DeletedAtUtc })
    .ToListAsync();                                                 // claim 1004

// Restore
var claim = await db.Claims.IgnoreQueryFilters().SingleAsync(c => c.ClaimId == 1004);
claim.IsDeleted = false;
claim.DeletedAtUtc = null;
await db.SaveChangesAsync();
```

`IgnoreQueryFilters()` applies to the whole query, including `Include`d navigations, and (before EF Core 10) removes **all** filters, including the tenant filter. That is a security risk in a multi-tenant app: if you ignore filters to see deleted rows, re-add the tenant condition yourself, or use EF Core 10 named filters to ignore only the soft-delete one.

## 4. Filters on Related Data and the Required-Navigation Pitfall

Filters apply to navigations too:

```csharp
var policy = await db.Policies
    .Include(p => p.Claims)            // soft-deleted claims are excluded from the collection
    .SingleAsync(p => p.PolicyId == 2);
Console.WriteLine(policy.Claims.Count);   // 1 after deleting 1004 (only 1003)
```

**The pitfall** appears when the **principal** of a **required** relationship has a filter. Suppose `Policy` is soft-deletable and policy 3 (Arjun Mehta, expired 2024) is soft-deleted:

```csharp
modelBuilder.Entity<Policy>().HasQueryFilter(p => !p.IsDeleted);

var claims = await db.Claims.Include(c => c.Policy).ToListAsync();
```

```sql
SELECT [c].*, [p0].*
FROM [Claims] AS [c]
INNER JOIN (
    SELECT [p].* FROM [Policies] AS [p] WHERE [p].[IsDeleted] = CAST(0 AS bit)
) AS [p0] ON [c].[PolicyId] = [p0].[PolicyId]
WHERE [c].[IsDeleted] = CAST(0 AS bit);
```

Because `Claim.Policy` is required, EF uses an `INNER JOIN`, so claims 1005 and 1006 **disappear from the result** even though they are not deleted. Without the `Include`, `db.Claims.CountAsync()` would still count them. The same query returns different rows depending on `Include`, which is a nasty bug to diagnose.

> **Warning:** EF Core logs a model-validation warning for this setup, roughly: "Entity 'Policy' has a global query filter defined and is the required end of a relationship with the entity 'Claim'. This may lead to unexpected results when the required entity is filtered out." Do not ignore it.

Fixes, in order of preference:

1. **Apply a consistent filter to both sides**: when a policy is soft-deleted, soft-delete its claims too, and give `Claim` a filter that also checks the policy (`c => !c.IsDeleted && !c.Policy.IsDeleted`), so both queries agree.
2. Make the navigation optional (`IsRequired(false)`) so EF uses a `LEFT JOIN` and `claim.Policy` can be `null`.
3. Put the filter only on the dependents.

## 5. Multi-Tenancy with a TenantId Filter

Suppose several insurers (tenants) share one database and every row carries a `TenantId`. Each request must only see its own tenant's rows.

```csharp
public interface ITenantProvider
{
    string TenantId { get; }
}

public sealed class HeaderTenantProvider(IHttpContextAccessor accessor) : ITenantProvider
{
    public string TenantId =>
        accessor.HttpContext?.User.FindFirst("tenant_id")?.Value      // from the JWT, not a raw header, in production
        ?? throw new InvalidOperationException("No tenant for this request.");
}

public interface ITenantOwned
{
    string TenantId { get; set; }
}
```

```csharp
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options, ITenantProvider tenant)
    : DbContext(options)
{
    // The filter must reference a member of the context, so EF re-evaluates it per context instance
    public string CurrentTenantId => tenant.TenantId;

    public DbSet<Claim> Claims => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Claim>().HasQueryFilter(c => c.TenantId == CurrentTenantId && !c.IsDeleted);
    }

    public override Task<int> SaveChangesAsync(CancellationToken ct = default)
    {
        foreach (var e in ChangeTracker.Entries<ITenantOwned>().Where(e => e.State == EntityState.Added))
            e.Entity.TenantId = CurrentTenantId;                  // stamp new rows
        return base.SaveChangesAsync(ct);
    }
}
```

```sql
SELECT ... FROM [Claims] AS [c]
WHERE [c].[TenantId] = @__ef_filter__CurrentTenantId_0 AND [c].[IsDeleted] = CAST(0 AS bit);
```

The tenant id becomes a **parameter** (the exact parameter name varies by version). This only works because the filter references a property of the context. If you captured a local variable or a constant in `OnModelCreating`, its value would be baked into the cached model and every tenant would see the first tenant's data.

**Lifetime rules**

- Register `ClaimsDbContext` as scoped (the default for `AddDbContext`) so each request gets a context with its own `ITenantProvider`.
- **Pooling caveat.** With `AddDbContextPool`, context instances are reused across requests and the constructor does not run per request, so constructor-injected scoped services (like a per-request tenant) do not work. Use a pooled factory and set the tenant each time you lease a context:

```csharp
services.AddPooledDbContextFactory<ClaimsDbContext>(o => o.UseSqlServer(cs));
services.AddScoped<ClaimsDbContextScopedFactory>();
services.AddScoped(sp => sp.GetRequiredService<ClaimsDbContextScopedFactory>().CreateDbContext());

public sealed class ClaimsDbContextScopedFactory(
    IDbContextFactory<ClaimsDbContext> pooledFactory, ITenantProvider tenant)
{
    public ClaimsDbContext CreateDbContext()
    {
        var context = pooledFactory.CreateDbContext();
        context.TenantId = tenant.TenantId;    // a settable property on the context, used by the filter
        return context;
    }
}
```

(For this pattern the context has a `public string TenantId { get; set; }` property instead of a constructor parameter. The pool resets state between leases, but not your custom property, so always set it.)

- Tenant filtering is defence in depth, not your only guard: also validate the tenant in authorization, and be careful with `IgnoreQueryFilters`, raw SQL and `ExecuteUpdate`/`ExecuteDelete` (filters apply to the latter two only through their LINQ `Where`).

## 6. Applying Filters to All Entities via an Interface

Configuring each entity by hand is error-prone. Loop over the model and build the lambda for every type implementing the interface:

```csharp
protected override void OnModelCreating(ModelBuilder modelBuilder)
{
    modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);

    foreach (var entityType in modelBuilder.Model.GetEntityTypes())
    {
        var clrType = entityType.ClrType;
        if (entityType.BaseType is not null) continue;              // filters go on root types only

        var e = Expression.Parameter(clrType, "e");
        Expression? body = null;

        if (typeof(ISoftDeletable).IsAssignableFrom(clrType))
            body = Expression.Not(Expression.Property(e, nameof(ISoftDeletable.IsDeleted)));

        if (typeof(ITenantOwned).IsAssignableFrom(clrType))
        {
            var tenantMatch = Expression.Equal(
                Expression.Property(e, nameof(ITenantOwned.TenantId)),
                Expression.Property(Expression.Constant(this), nameof(CurrentTenantId)));  // context member
            body = body is null ? tenantMatch : Expression.AndAlso(body, tenantMatch);
        }

        if (body is not null)
            modelBuilder.Entity(clrType).HasQueryFilter(Expression.Lambda(body, e));
    }
}
```

- `Expression.Constant(this)` refers to the context instance; EF recognises it and parameterises `CurrentTenantId` per context, the same as the lambda form.
- Before EF Core 10, put all conditions in one lambda (as above) because a second `HasQueryFilter` call replaces the first.
- A generic helper (`static void ApplySoftDelete<T>(ModelBuilder b) where T : class, ISoftDeletable => b.Entity<T>().HasQueryFilter(x => !x.IsDeleted);` invoked via reflection) is an alternative to hand-built expressions.

## 7. EF Core 10: Named Query Filters

EF Core 10 lets an entity have several filters with names, so you can ignore one and keep the other. The shape below matches the announced API; check the exact signatures for your version.

```csharp
modelBuilder.Entity<Claim>()
    .HasQueryFilter("SoftDelete", c => !c.IsDeleted)
    .HasQueryFilter("Tenant", c => c.TenantId == CurrentTenantId);

// Admin "recycle bin": include deleted rows but STILL only this tenant's rows
var deletedForTenant = await db.Claims
    .IgnoreQueryFilters(["SoftDelete"])
    .Where(c => c.IsDeleted)
    .ToListAsync();

// IgnoreQueryFilters() with no arguments still removes all filters
```

| | Before EF Core 10 | EF Core 10 |
| --- | --- | --- |
| Filters per entity | One (combine with `&&`) | Many, each named |
| Ignore | All or nothing | Selected names, or all |
| Soft delete + tenant | Ignoring for recycle bin also drops tenant isolation | Ignore just `"SoftDelete"` |

Keep filter names in constants (`QueryFilters.SoftDelete`) to avoid typos.

## 8. Indexes for Filtered Columns

Every query now has `IsDeleted = 0` and/or `TenantId = @t` in its `WHERE`. Index accordingly.

```csharp
b.HasIndex(c => new { c.TenantId, c.Status });                 // tenant first: every query filters on it

b.HasIndex(c => c.PolicyId)
 .HasFilter("[IsDeleted] = 0");                                // filtered index on live rows only

modelBuilder.Entity<Policy>()
    .HasIndex(p => new { p.TenantId, p.PolicyNo })
    .IsUnique()
    .HasFilter("[IsDeleted] = 0");                             // policy numbers unique among live rows
```

```sql
CREATE INDEX [IX_Claims_PolicyId] ON [Claims] ([PolicyId]) WHERE [IsDeleted] = 0;
CREATE UNIQUE INDEX [IX_Policies_TenantId_PolicyNo] ON [Policies] ([TenantId], [PolicyNo]) WHERE [IsDeleted] = 0;
```

Note: SQL Server can only use a filtered index when the query's predicate matches it and is not hidden behind a parameter it cannot reason about; `IsDeleted = CAST(0 AS bit)` from the filter is a literal, so it works. See the SQL section's "Indexes" page for filtered and composite index design.

## 9. Alternatives: Row-Level Security and Database-per-Tenant

| Approach | How | Isolation strength | Ops cost | Notes |
| --- | --- | --- | --- | --- |
| EF global query filter (shared tables) | `TenantId` column + `HasQueryFilter` | Application-level; bypassed by raw SQL, `IgnoreQueryFilters`, other tools | Low | Simple, one schema, easy cross-tenant reporting |
| SQL Server row-level security (RLS) | Security policy + predicate function using `SESSION_CONTEXT(N'TenantId')` | Database-enforced for every client | Medium | Set session context per connection (e.g. a `DbConnectionInterceptor`); works for Dapper and ad-hoc queries too |
| Schema-per-tenant | Same tables in `tenant1.Claims`, `tenant2.Claims` | Strong | Medium-high | Migrations per schema; model caching per schema needs care |
| Database-per-tenant | Connection string chosen per request | Strongest; easy per-tenant backup/restore | High (many databases) | Use `AddDbContext` with a per-request connection string; elastic pools help |

A common combination is the EF filter (convenience, correct LINQ) plus RLS as a safety net. Sketch of the RLS side:

```sql
CREATE FUNCTION dbo.fn_TenantPredicate(@TenantId varchar(20))
RETURNS TABLE WITH SCHEMABINDING
AS RETURN SELECT 1 AS ok WHERE @TenantId = CAST(SESSION_CONTEXT(N'TenantId') AS varchar(20));

CREATE SECURITY POLICY TenantPolicy
ADD FILTER PREDICATE dbo.fn_TenantPredicate(TenantId) ON dbo.Claims
WITH (STATE = ON);
```

```csharp
// DbConnectionInterceptor: set the session context whenever EF opens a connection
public override async Task ConnectionOpenedAsync(DbConnection connection, ConnectionEndEventData eventData, CancellationToken ct = default)
{
    await using var cmd = connection.CreateCommand();
    cmd.CommandText = "EXEC sp_set_session_context @key = N'TenantId', @value = @t, @read_only = 1;";
    var p = cmd.CreateParameter(); p.ParameterName = "@t"; p.Value = _tenant.TenantId; cmd.Parameters.Add(p);
    await cmd.ExecuteNonQueryAsync(ct);
}
```

`@read_only = 1` prevents later code on the same connection from changing the tenant. Be careful with connection pooling: session context is reset when a pooled connection is reused, so set it on every open, as above.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `HasQueryFilter` adds a predicate to every query for the entity, including `Include`s, navigations and the `Where` of bulk operations.
- Soft delete: `IsDeleted` + `DeletedAtUtc`, a `!IsDeleted` filter, and an interceptor or `SaveChanges` override turning `Deleted` into `Modified`.
- `ExecuteDeleteAsync` bypasses soft-delete conversion and hard-deletes.
- `IgnoreQueryFilters()` removes all filters (including tenant filters) before EF Core 10; named filters in EF Core 10 allow ignoring one.
- A filter on the principal of a required relationship turns `Include` into an `INNER JOIN` that hides dependents; EF warns about it.
- Tenant filters must reference a context member so the value is parameterised per context; never capture a constant.
- Context pooling reuses instances, so per-request tenant values must be set on each lease, not via the constructor.
- Index the filter columns (tenant first; filtered indexes on `IsDeleted = 0`).
- RLS gives database-enforced isolation; database-per-tenant gives the strongest isolation at higher cost.

**Cheat sheet**

```csharp
b.HasQueryFilter(c => !c.IsDeleted);
b.HasQueryFilter(c => c.TenantId == CurrentTenantId && !c.IsDeleted);   // one filter pre-EF 10
b.HasQueryFilter("SoftDelete", c => !c.IsDeleted);                       // EF Core 10 named
db.Claims.IgnoreQueryFilters();                                          // all filters off
db.Claims.IgnoreQueryFilters(["SoftDelete"]);                            // EF Core 10: one off
entry.State = EntityState.Modified; entry.Entity.IsDeleted = true;       // in SavingChanges
o.AddInterceptors(sp.GetRequiredService<SoftDeleteInterceptor>());
modelBuilder.Entity(clrType).HasQueryFilter(Expression.Lambda(body, e)); // loop over model
b.HasIndex(c => c.PolicyId).HasFilter("[IsDeleted] = 0");
```

**Checklist**

- [ ] Add `IsDeleted`/`DeletedAtUtc` to `Claim` with a `!IsDeleted` filter
- [ ] Write a `SoftDeleteInterceptor` and confirm `Remove` produces an `UPDATE`
- [ ] Count claims with and without `IgnoreQueryFilters` (6 vs 7 after deleting 1004)
- [ ] Reproduce the required-navigation pitfall with a filtered `Policy` and `Include`
- [ ] Add a `TenantId` filter driven by `ITenantProvider` and inspect the parameterised SQL
- [ ] Apply soft-delete and tenant filters to all entities with a model loop
- [ ] Try EF Core 10 named filters and ignore only `SoftDelete`
- [ ] Add a filtered unique index on `PolicyNo`

**Interview questions (short answers)**

1. **What is a global query filter?** A model-level LINQ predicate EF adds to every query for an entity type.
2. **How do you implement soft delete in EF Core?** An `IsDeleted` flag, a `!IsDeleted` query filter, and converting `Deleted` entries to `Modified` in an interceptor or `SaveChanges` override.
3. **How do you see soft-deleted rows?** `IgnoreQueryFilters()` on the query.
4. **Why is `IgnoreQueryFilters()` risky in multi-tenant apps?** Before EF Core 10 it removes every filter, including tenant isolation.
5. **What are named query filters?** EF Core 10 feature allowing several named filters per entity and ignoring them selectively.
6. **What is the required-navigation pitfall?** Filtering the principal of a required relationship makes `Include` use an `INNER JOIN` that drops dependents whose principal is filtered out.
7. **Why must a tenant filter reference a context property?** So EF parameterises it per context instance; a captured constant is baked into the cached model.
8. **Why does context pooling complicate multi-tenancy?** Pooled instances are reused and constructors do not run per request, so the tenant must be set each time the context is leased.
9. **Do filters apply to `ExecuteUpdate`/`ExecuteDelete`?** Yes, to their `Where`; but `ExecuteDelete` bypasses soft-delete conversion.
10. **How do you apply a filter to every entity implementing an interface?** Loop over `modelBuilder.Model.GetEntityTypes()`, build a lambda with `Expression`, and call `HasQueryFilter` on root types.
11. **Can derived types have their own filter?** No; filters are defined on the root of the hierarchy.
12. **How should you index soft-deleted tables?** Filtered indexes `WHERE IsDeleted = 0`, and filtered unique indexes for business keys.
13. **What is SQL Server row-level security?** A database-enforced filter predicate (often based on `SESSION_CONTEXT`) applied to every query from any client.
14. **When choose database-per-tenant?** When tenants need strong isolation, separate backups or data residency, and you can afford the operational cost.
15. **Are filters applied to `FromSql` queries?** Yes; EF wraps the SQL as a subquery and adds the predicate. They are not applied to `ExecuteSql` or Dapper.
