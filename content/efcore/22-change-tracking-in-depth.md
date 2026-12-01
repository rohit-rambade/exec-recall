# Change Tracking in Depth

How `ClaimsDbContext` knows what to write when you call `SaveChanges`: entity states, snapshot change detection, the `ChangeTracker` and `EntityEntry` APIs, identity resolution, tracking vs no-tracking queries, and how to attach disconnected entities (the Web API PUT scenario) without overwriting data by accident.

## 1. Entity States

Every entity instance a context knows about has exactly one `EntityState`. `SaveChanges` reads the states and turns them into SQL.

| State | Meaning | What `SaveChanges` does | Typical way to get there |
| --- | --- | --- | --- |
| `Detached` | Not tracked by this context | Nothing | `new Claim()`, `AsNoTracking()` results, after `ChangeTracker.Clear()` |
| `Added` | New, not yet in the database | `INSERT` | `Add`, `AddRange`, adding to a tracked navigation |
| `Unchanged` | Tracked, same as the database | Nothing | Tracking query, `Attach`, after a successful `SaveChanges` |
| `Modified` | Tracked, at least one property changed | `UPDATE` (modified columns only) | Changing a property, `Update`, `IsModified = true` |
| `Deleted` | Tracked, to be removed | `DELETE` | `Remove`, cascade from a deleted principal |

```mermaid
stateDiagram-v2
    [*] --> Detached : new Claim()
    Detached --> Added : Add()
    Detached --> Unchanged : Attach() / tracking query
    Detached --> Modified : Update()
    Unchanged --> Modified : property changed + DetectChanges
    Unchanged --> Deleted : Remove()
    Modified --> Deleted : Remove()
    Modified --> Unchanged : SaveChanges()
    Added --> Unchanged : SaveChanges()
    Added --> Detached : Remove() (never saved)
    Deleted --> Detached : SaveChanges()
    Unchanged --> Detached : Clear() / State = Detached
```

Two transitions surprise people:

- Calling `Remove` on an `Added` entity just detaches it: nothing was in the database, so there is nothing to delete.
- After `SaveChanges`, `Deleted` entities become `Detached` and `Added`/`Modified` entities become `Unchanged` (the snapshot is reset to the new values).

## 2. Snapshot Change Detection and DetectChanges

By default EF Core uses **snapshot change tracking**. When a tracking query materializes an entity, EF stores a copy of every property value (the *original values*). Your entity is a plain POCO with no change notification, so EF finds changes by comparing current values against that snapshot. That comparison is `DetectChanges`.

```csharp
await using var db = new ClaimsDbContext(options);

var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);   // Pending, 15000, ApprovedAmount NULL
Console.WriteLine(db.Entry(claim).State);       // Unchanged

claim.Status = ClaimStatus.Approved;            // plain property set: EF does not know yet
claim.ApprovedAmount = 15000m;

Console.WriteLine(db.Entry(claim).State);       // Modified (Entry() runs DetectChanges for this entity)
```

**`DetectChanges` runs automatically** before these calls (when `AutoDetectChangesEnabled` is true, the default):

- `SaveChanges` / `SaveChangesAsync`
- `ChangeTracker.Entries()`, `ChangeTracker.HasChanges()`
- `DbContext.Entry(entity)` (local detection for that entity only)
- `DbSet<T>.Local`
- Some `Add`/`Attach`/`Remove` calls and query execution for consistency

You rarely need to call `db.ChangeTracker.DetectChanges()` yourself, except when you turned automatic detection off (section 10).

## 3. ChangeTracker.Entries() and DebugView

`ChangeTracker` is the context's view of everything it tracks. `Entries()` returns an `EntityEntry` for each tracked instance.

```csharp
var claims = await db.Claims.Where(c => c.PolicyId == 1).ToListAsync();   // 1001, 1002
claims[1].Amount = 110000m;                                               // change 1002
db.Claims.Add(new Claim { ClaimId = 1008, PolicyId = 1, HospitalId = 4,
    ClaimDate = new DateOnly(2025, 12, 10), Amount = 20000m, Status = ClaimStatus.Pending });

foreach (var e in db.ChangeTracker.Entries<Claim>())
    Console.WriteLine($"{e.Entity.ClaimId}: {e.State}");

Console.WriteLine(db.ChangeTracker.HasChanges());
```

```text
1001: Unchanged
1002: Modified
1008: Added
True
```

**`DebugView`** prints the tracker's state in a readable form, which is the fastest way to answer "why did EF generate that UPDATE?".

```csharp
Console.WriteLine(db.ChangeTracker.DebugView.ShortView);
Console.WriteLine(db.ChangeTracker.DebugView.LongView);
```

```text
Claim {ClaimId: 1001} Unchanged
Claim {ClaimId: 1002} Modified
Claim {ClaimId: 1008} Added

Claim {ClaimId: 1002} Modified
  ClaimId: 1002 PK
  Amount: 110000 Modified Originally 120000
  ApprovedAmount: <null>
  ClaimDate: 9/2/2025
  HospitalId: 2 FK
  PolicyId: 1 FK
  Status: 'Pending'
  Hospital: <null>
  Policy: <null>
...
```

(`LongView` output trimmed; formatting of dates and decimals depends on culture and EF version.) In the debugger you can also expand `db.ChangeTracker.DebugView` directly.

## 4. Working with a Single Entry: State, IsModified, Original and Current Values

`db.Entry(entity)` gives you an `EntityEntry<T>` with full control over one entity.

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);
var entry = db.Entry(claim);

claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 15000m;

// State
Console.WriteLine(entry.State);                                         // Modified

// Per-property flags and values
var status = entry.Property(c => c.Status);
Console.WriteLine(status.IsModified);                                   // True
Console.WriteLine(status.OriginalValue);                                // Pending
Console.WriteLine(status.CurrentValue);                                 // Approved
Console.WriteLine(entry.Property(c => c.Amount).IsModified);            // False

// All values as a property bag
PropertyValues original = entry.OriginalValues;
PropertyValues current  = entry.CurrentValues;
foreach (var p in entry.Properties.Where(p => p.IsModified))
    Console.WriteLine($"{p.Metadata.Name}: {p.OriginalValue ?? "NULL"} -> {p.CurrentValue}");
```

```text
ApprovedAmount: NULL -> 15000
Status: Pending -> Approved
```

**Useful manipulations**

```csharp
entry.Property(c => c.Status).IsModified = false;       // do not write Status (reverts the flag, not the value)
entry.CurrentValues.SetValues(dto);                     // copy matching property names from a DTO
entry.OriginalValues.SetValues(entry.CurrentValues);    // treat current values as "what the DB has"
entry.State = EntityState.Unchanged;                    // discard pending changes for this entity (values stay)
await entry.ReloadAsync();                              // re-read the row and overwrite current + original values
```

`CurrentValues.SetValues(object)` only marks properties whose values actually differ as modified, which is why it is the preferred way to copy a DTO onto a tracked entity (see section 7).

## 5. Identity Resolution: One Instance per Key

A context tracks **at most one instance per entity type and primary key**. If a tracking query returns a row whose key is already tracked, EF hands back the existing instance.

```csharp
var a = await db.Claims.SingleAsync(c => c.ClaimId == 1003);
var b = await db.Claims.SingleAsync(c => c.ClaimId == 1003);
Console.WriteLine(ReferenceEquals(a, b));     // True: same object
```

Consequences you must know:

- **Tracked values are not refreshed.** If another process changed claim 1003 between the two queries, `b` still shows the old values, because EF keeps the tracked instance (and any local edits). Use `ReloadAsync()`, a new context, or `AsNoTracking()` to see fresh data.
- **Shared principals in graphs.** `db.Claims.Include(c => c.Policy)` for claims 1001 and 1002 gives one `Policy` object for POL-1001, referenced by both claims.
- **"The instance of entity type 'Claim' cannot be tracked because another instance with the key value '{ClaimId: 1003}' is already being tracked."** This happens when you `Attach`/`Update` a second instance with a key the context already tracks, typically a DTO-mapped object after you already loaded the same row.

```csharp
var loaded = await db.Claims.SingleAsync(c => c.ClaimId == 1003);
var fromRequest = new Claim { ClaimId = 1003, PolicyId = 2, HospitalId = 2,
    ClaimDate = new DateOnly(2025, 7, 15), Amount = 30000m, ApprovedAmount = 28000m, Status = ClaimStatus.Approved };
db.Update(fromRequest);   // InvalidOperationException: already tracking ClaimId 1003
```

Fix: copy values onto the tracked instance (`db.Entry(loaded).CurrentValues.SetValues(fromRequest)`) instead of attaching a second one.

## 6. Tracking vs AsNoTracking vs AsNoTrackingWithIdentityResolution

| Behaviour | Tracking (default) | `AsNoTracking()` | `AsNoTrackingWithIdentityResolution()` |
| --- | --- | --- | --- |
| Entities tracked after the query | Yes | No (`Detached`) | No (`Detached`) |
| Snapshot stored | Yes | No | No |
| Same key returned twice | Same instance | **Two separate instances** | Same instance (within this query only) |
| Picks up already-tracked instance | Yes | No | No |
| Can call `SaveChanges` on results | Yes | Only after `Attach`/`Update` | Only after `Attach`/`Update` |
| Cost | Highest | Lowest | In between (uses a temporary tracker) |
| Use for | Load, modify, save | Read-only lists, API GETs | Read-only graphs where duplicates matter |

```csharp
var withPolicy = await db.Claims.AsNoTracking()
    .Include(c => c.Policy)
    .Where(c => c.PolicyId == 1)
    .ToListAsync();
Console.WriteLine(ReferenceEquals(withPolicy[0].Policy, withPolicy[1].Policy));   // False: POL-1001 materialized twice

var resolved = await db.Claims.AsNoTrackingWithIdentityResolution()
    .Include(c => c.Policy)
    .Where(c => c.PolicyId == 1)
    .ToListAsync();
Console.WriteLine(ReferenceEquals(resolved[0].Policy, resolved[1].Policy));       // True
```

**Projections:** a `Select` into a DTO or anonymous type is never tracked. If the projection contains entity instances (`Select(c => new { c, c.Policy })`), those entities are tracked in a tracking query.

**`QueryTrackingBehavior` default:** a context starts with `QueryTrackingBehavior.TrackAll`. For read-heavy contexts, change the default and opt in with `AsTracking()`:

```csharp
services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));

// per context instance
db.ChangeTracker.QueryTrackingBehavior = QueryTrackingBehavior.NoTrackingWithIdentityResolution;

// opt back in for one query
var claim = await db.Claims.AsTracking().SingleAsync(c => c.ClaimId == 1007);
```

## 7. Disconnected Entities: Attach, Update, Add, Remove

In a Web API, the context that loaded a claim (GET) is gone by the time the client sends a PUT. The object you build from the request body is **disconnected**: the new context knows nothing about it. You must tell EF its state.

| Method | State set on the root | What happens to reachable related entities | SQL on `SaveChanges` |
| --- | --- | --- | --- |
| `Add(e)` | `Added` | `Added` (unless already tracked) | `INSERT` |
| `Attach(e)` | `Unchanged` | Key set → `Unchanged`; generated key not set → `Added` | Nothing until you modify something |
| `Update(e)` | `Modified` (**all properties**) | Key set → `Modified`; generated key not set → `Added` | `UPDATE` of every column |
| `Remove(e)` | `Deleted` | Attached as `Unchanged` if not tracked | `DELETE` |

Because `Claim` keys use `ValueGeneratedNever()`, EF cannot use "key is set?" to tell new from existing: `Update` and `Attach` treat every reachable entity as existing.

**The PUT scenario: `PUT /api/claims/1007`**

```csharp
public record UpdateClaimRequest(decimal Amount, decimal? ApprovedAmount, ClaimStatus Status);
```

**Option A: `Update` (one round trip, but overwrites every column)**

```csharp
var claim = new Claim
{
    ClaimId = 1007, Amount = req.Amount, ApprovedAmount = req.ApprovedAmount, Status = req.Status
    // PolicyId, HospitalId, ClaimDate left at defaults (0, 0, 0001-01-01)!
};
db.Claims.Update(claim);
await db.SaveChangesAsync(ct);
```

Generated SQL (SQL Server, simplified):

```sql
UPDATE [Claims] SET [Amount] = @p0, [ApprovedAmount] = @p1, [ClaimDate] = @p2,
                    [HospitalId] = @p3, [PolicyId] = @p4, [Status] = @p5
WHERE [ClaimId] = @p6;
-- @p2 = '0001-01-01', @p3 = 0, @p4 = 0  -> FK violation, or silent data loss on non-FK columns
```

**Pitfall:** `Update` marks **all** properties as modified. Every column the client did not send is overwritten with the default value. Only use `Update` when the incoming object is complete (all columns), and remember it also cascades `Modified` to any navigations you filled in.

**Option B: `Attach` + mark specific properties (one round trip, only the columns you choose)**

```csharp
var claim = new Claim { ClaimId = 1007, Amount = req.Amount, ApprovedAmount = req.ApprovedAmount, Status = req.Status };
db.Claims.Attach(claim);                                    // Unchanged
var entry = db.Entry(claim);
entry.Property(c => c.Amount).IsModified = true;
entry.Property(c => c.ApprovedAmount).IsModified = true;
entry.Property(c => c.Status).IsModified = true;
await db.SaveChangesAsync(ct);
```

```sql
UPDATE [Claims] SET [Amount] = @p0, [ApprovedAmount] = @p1, [Status] = @p2
WHERE [ClaimId] = @p3;
```

If the row does not exist, zero rows are affected and EF throws `DbUpdateConcurrencyException` (it expected one row). Catch it and return 404.

**Option C: load, copy, save (two round trips, safest; usual recommendation)**

```csharp
var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == id, ct);
if (claim is null) return NotFound();
db.Entry(claim).CurrentValues.SetValues(req);   // copies Amount, ApprovedAmount, Status by name
await db.SaveChangesAsync(ct);                  // UPDATE only columns whose values changed
```

This handles 404 naturally, lets you validate business rules against the current row, works with concurrency tokens, and sends no `UPDATE` at all if nothing changed. The Saving Data: Add, Update & Delete page compares these options further.

**`Remove` on a disconnected entity** attaches it then marks it `Deleted`, so a stub with only the key is enough: `db.Remove(new Claim { ClaimId = 1004 });`.

## 8. TrackGraph for Fine-Grained Control

`Attach`/`Update` apply one rule to the whole graph. `ChangeTracker.TrackGraph` visits every reachable entity and lets you decide each state, e.g. a policy with a mix of new and existing claims sent by a client.

```csharp
// Client sends POL-1004 with existing claim 1007 (edited) and a new claim 1009
var newClaimIds = new HashSet<int> { 1009 };

db.ChangeTracker.TrackGraph(policy, node =>
{
    var entry = node.Entry;
    if (entry.IsKeySet && entry.Entity is Claim c && newClaimIds.Contains(c.ClaimId))
        entry.State = EntityState.Added;
    else if (entry.Entity is Claim)
        entry.State = EntityState.Modified;
    else
        entry.State = EntityState.Unchanged;   // the Policy itself is unchanged
});
await db.SaveChangesAsync(ct);
```

`TrackGraph` stops traversing at entities that are already tracked, and you must set a state for each node (a node left `Detached` is not tracked and its children are not visited). Because our keys are not database-generated, you need your own signal for "new" (a set of ids, a flag on the DTO, or an existence query).

## 9. ChangeTracker.Clear()

`Clear()` detaches every tracked entity, as if you had a fresh context, but keeps the connection and configuration.

```csharp
foreach (var batch in claimIds.Chunk(500))
{
    var claims = await db.Claims.Where(c => batch.Contains(c.ClaimId)).ToListAsync(ct);
    foreach (var c in claims) c.Status = ClaimStatus.Settled;
    await db.SaveChangesAsync(ct);
    db.ChangeTracker.Clear();   // stop the tracker growing for the next batch
}
```

Use it in long-running loops, import jobs and tests (arrange with one context state, then `Clear()` to assert against a clean tracker). Prefer a new short-lived context per unit of work in normal request code, and prefer `ExecuteUpdateAsync` when the update is set-based.

## 10. Auto-Detect Changes and Performance

`DetectChanges` is O(number of tracked entities × properties). With a few dozen entities it is free. With tens of thousands of tracked entities, calling an API that triggers it (like `Add` in a loop or `Entry()`) repeatedly becomes slow.

```csharp
db.ChangeTracker.AutoDetectChangesEnabled = false;
try
{
    foreach (var row in importRows)
        db.Claims.Add(Map(row));        // no DetectChanges per Add
    db.ChangeTracker.DetectChanges();   // once, explicitly (needed if you modified tracked entities)
    await db.SaveChangesAsync(ct);
}
finally
{
    db.ChangeTracker.AutoDetectChangesEnabled = true;
}
```

Better levers, in order of impact:

1. Do not track what you will not save: `AsNoTracking()` or projections.
2. Use `AddRange` instead of many `Add` calls.
3. Use `ExecuteUpdateAsync`/`ExecuteDeleteAsync` for set-based changes (no tracking at all).
4. Keep contexts short-lived; `Clear()` between batches.
5. Only then consider turning off `AutoDetectChangesEnabled`.

Related tracker options: `ChangeTracker.LazyLoadingEnabled`, `CascadeDeleteTiming` and `DeleteOrphansTiming` (`Immediate` by default, or `OnSaveChanges`).

## 11. Notification Entities (Briefly)

Instead of snapshots, entities can notify EF when they change by implementing `INotifyPropertyChanged` (and optionally `INotifyPropertyChanging`). EF then does not need to scan for changes.

```csharp
modelBuilder.Entity<Claim>()
    .HasChangeTrackingStrategy(ChangeTrackingStrategy.ChangedNotifications);
// or for all entities: modelBuilder.HasChangeTrackingStrategy(...)
```

| Strategy | Snapshot of originals | Entity must implement |
| --- | --- | --- |
| `Snapshot` (default) | Yes | Nothing |
| `ChangedNotifications` | Yes | `INotifyPropertyChanged` |
| `ChangingAndChangedNotifications` | No | `INotifyPropertyChanging` + `INotifyPropertyChanged` |
| `ChangingAndChangedNotificationsWithOriginalValues` | Yes | Both |

Collections must also notify (e.g. `ObservableCollection<T>` or `ObservableHashSet<T>`). Change-tracking proxies (`UseChangeTrackingProxies()` from `Microsoft.EntityFrameworkCore.Proxies`, virtual properties) generate this for you. In practice almost every app stays on snapshot tracking; consider notifications only when profiling shows `DetectChanges` dominating with very large tracked sets.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Five states: `Detached`, `Added`, `Unchanged`, `Modified`, `Deleted`; `SaveChanges` maps them to `INSERT`/`UPDATE`/`DELETE` and resets states afterwards.
- Snapshot tracking stores original values on load; `DetectChanges` compares and runs automatically before `SaveChanges`, `Entries()` and `Entry()`.
- `ChangeTracker.DebugView.LongView` shows each entity's state and every modified property with its original value.
- A context tracks one instance per key; tracking queries return the existing instance and do not refresh its values.
- `AsNoTracking` is cheapest but duplicates shared principals; `AsNoTrackingWithIdentityResolution` de-duplicates without tracking.
- Default `QueryTrackingBehavior` is `TrackAll`; change it with `UseQueryTrackingBehavior` and opt back in with `AsTracking()`.
- `Update` marks every property modified, so a partial DTO overwrites columns with defaults; prefer load-and-copy or `Attach` + `IsModified`.
- With `ValueGeneratedNever()` keys, EF cannot infer new vs existing from the key value.
- `TrackGraph` lets you set the state per node; `Clear()` detaches everything.

**Cheat sheet**

```csharp
db.Entry(e).State                                  // read / set state
db.Entry(e).Property(x => x.Status).IsModified     // per-property flag
db.Entry(e).Property(x => x.Status).OriginalValue  // value from snapshot
db.Entry(e).OriginalValues / .CurrentValues        // PropertyValues bags
db.Entry(e).CurrentValues.SetValues(dto)           // copy DTO, marks only real changes
await db.Entry(e).ReloadAsync()                    // refresh from DB
db.ChangeTracker.Entries<Claim>()                  // all tracked claims
db.ChangeTracker.HasChanges()
db.ChangeTracker.DetectChanges()
db.ChangeTracker.DebugView.LongView                // full dump
db.ChangeTracker.Clear()                           // detach all
db.ChangeTracker.AutoDetectChangesEnabled = false
db.ChangeTracker.QueryTrackingBehavior = QueryTrackingBehavior.NoTracking
db.ChangeTracker.TrackGraph(root, n => n.Entry.State = EntityState.Unchanged)
query.AsNoTracking() / .AsNoTrackingWithIdentityResolution() / .AsTracking()
db.Add(e) / db.Attach(e) / db.Update(e) / db.Remove(e)
```

**Checklist**

- [ ] Print `ChangeTracker.DebugView.LongView` after modifying claim 1007 and read the "Originally" values
- [ ] Show that two tracking queries for the same key return the same instance
- [ ] Compare `AsNoTracking` and `AsNoTrackingWithIdentityResolution` with `Include(c => c.Policy)` for policy 1
- [ ] Reproduce the "another instance with the same key is already being tracked" error and fix it with `SetValues`
- [ ] Implement a PUT three ways (Update, Attach + IsModified, load-and-copy) and compare the generated SQL
- [ ] Use `TrackGraph` to save a policy with one existing and one new claim
- [ ] Use `ChangeTracker.Clear()` in a batch loop
- [ ] Set the context default to no-tracking and use `AsTracking()` where you save

**Interview questions (short answers)**

1. **What entity states does EF Core have?** `Detached`, `Added`, `Unchanged`, `Modified`, `Deleted`.
2. **How does EF Core detect changes to POCO entities?** It stores a snapshot of original values on load and `DetectChanges` compares current values to it.
3. **When is `DetectChanges` called?** Automatically before `SaveChanges`, `ChangeTracker.Entries()`, `HasChanges()`, `Entry()` and `Local`, unless `AutoDetectChangesEnabled` is false.
4. **What is identity resolution?** The guarantee that a context tracks only one instance per entity key; queries return the already-tracked instance.
5. **Does a second tracking query refresh a tracked entity's values?** No. The existing instance is returned unchanged; use `ReloadAsync` or a new context.
6. **`AsNoTracking` vs `AsNoTrackingWithIdentityResolution`?** Both skip tracking; the second de-duplicates entities with the same key within the query result.
7. **What does `Update` do that `Attach` does not?** `Update` marks the entity and all its properties `Modified`; `Attach` marks it `Unchanged`.
8. **Why is `Update` dangerous with a partial DTO?** Every column is written, so unset properties overwrite real data with defaults.
9. **How do you update only specific columns of a disconnected entity?** `Attach` it and set `Property(...).IsModified = true` for those properties, or load it and use `CurrentValues.SetValues`.
10. **What causes "another instance with the key value is already being tracked"?** Attaching or updating a second object with a key the context already tracks; copy values onto the tracked one instead.
11. **What is `TrackGraph` for?** Walking a disconnected graph and setting each entity's state individually.
12. **When would you use `ChangeTracker.Clear()`?** Batch jobs and tests, to drop tracked entities and keep the tracker small.
13. **How do you make no-tracking the default?** `UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking)` on the options, then `AsTracking()` per query.
14. **What is `DebugView`?** A readable dump of the tracker (`ShortView`, `LongView`) showing states, keys and modified properties with original values.
15. **What are notification entities?** Entities implementing `INotifyPropertyChanged`/`Changing` so EF is told about changes instead of scanning snapshots.
