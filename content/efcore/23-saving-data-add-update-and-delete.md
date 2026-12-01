# Saving Data: Add, Update & Delete

Everything about writing to `TechNotesDb` with EF Core: inserting single entities and graphs, what `SaveChanges` actually does, updating tracked and disconnected entities, deleting (tracked, stub and cascade), set-based `ExecuteUpdateAsync`/`ExecuteDeleteAsync`, return values, cancellation, batching and the mistakes that cause lost data or slow saves.

## 1. Adding Entities: Add and AddRange

`Add` puts an entity in the `Added` state; nothing hits the database until `SaveChanges`. Our keys use `ValueGeneratedNever()`, so you must set them yourself.

```csharp
await using var db = new ClaimsDbContext(options);

var claim = new Claim
{
    ClaimId = 1008, PolicyId = 1, HospitalId = 4,
    ClaimDate = new DateOnly(2025, 12, 10), Amount = 20000m, Status = ClaimStatus.Pending
};
db.Claims.Add(claim);                     // or db.Add(claim)
Console.WriteLine(db.Entry(claim).State); // Added

int rows = await db.SaveChangesAsync();   // 1
```

Generated SQL (SQL Server, simplified):

```sql
INSERT INTO [Claims] ([ClaimId], [Amount], [ApprovedAmount], [ClaimDate], [HospitalId], [PolicyId], [Status])
VALUES (@p0, @p1, @p2, @p3, @p4, @p5, @p6);
-- @p0=1008, @p1=20000.00, @p2=NULL, @p3='2025-12-10', @p4=4, @p5=1, @p6='Pending'
```

`AddRange` adds several at once and triggers change detection once instead of once per entity:

```csharp
db.Claims.AddRange(claimA, claimB, claimC);   // also AddRangeAsync, only needed for HiLo key generation
```

`AddAsync` exists only for value generators that need the database (e.g. SQL Server HiLo sequences); for everything else use the synchronous `Add`.

### Inserting a graph: a new policy with its claims

Imran Khan (patient 105) has no policy. Add one with two claims in a single call; EF walks the navigations and marks every reachable new entity `Added`.

```csharp
var policy = new Policy
{
    PolicyId = 5, PatientId = 105, PolicyNo = "POL-1005", SumInsured = 300000m,
    StartDate = new DateOnly(2025, 12, 1), EndDate = new DateOnly(2026, 11, 30),
    Claims =
    [
        new Claim { ClaimId = 1009, HospitalId = 4, ClaimDate = new DateOnly(2025, 12, 15),
                    Amount = 18000m, Status = ClaimStatus.Pending },
        new Claim { ClaimId = 1010, HospitalId = 2, ClaimDate = new DateOnly(2025, 12, 20),
                    Amount = 42000m, Status = ClaimStatus.Pending }
    ]
};
db.Policies.Add(policy);
int rows = await db.SaveChangesAsync();
Console.WriteLine(rows);                         // 3 (1 policy + 2 claims)
Console.WriteLine(policy.Claims[0].PolicyId);    // 5: FK fixed up from the navigation
```

```sql
INSERT INTO [Policies] ([PolicyId], [EndDate], [PatientId], [PolicyNo], [StartDate], [SumInsured])
VALUES (@p0, @p1, @p2, @p3, @p4, @p5);
INSERT INTO [Claims] ([ClaimId], [Amount], [ApprovedAmount], [ClaimDate], [HospitalId], [PolicyId], [Status])
VALUES (@p6, @p7, @p8, @p9, @p10, @p11, @p12),
       (@p13, @p14, @p15, @p16, @p17, @p18, @p19);
```

You never set `Claim.PolicyId`: **relationship fix-up** copied it from the parent. To link to an *existing* principal (hospital 4) set the FK value, not the navigation to a new `Hospital` object, or EF will try to insert that hospital too.

## 2. How SaveChanges Works

```mermaid
flowchart LR
    A[SaveChanges] --> B[DetectChanges]
    B --> C[SavingChanges event / interceptors]
    C --> D[Build commands from Added / Modified / Deleted entries]
    D --> E[Sort by dependencies]
    E --> F[Batch into as few round trips as possible]
    F --> G[Execute inside a transaction]
    G --> H[Read back generated values, check rows affected]
    H --> I[Commit, AcceptAllChanges, SavedChanges event]
```

1. **Detect changes**: runs `DetectChanges` (unless auto-detect is off) so every modified property is known.
2. **Build commands**: one `INSERT` per `Added`, one `UPDATE` per `Modified` (only modified columns), one `DELETE` per `Deleted` entity.
3. **Order**: commands are topologically sorted by foreign keys: principals are inserted before dependents (`Policies` before `Claims`) and dependents deleted before principals.
4. **Batch**: multiple commands are sent in one round trip (section 9). The example above is one round trip for three rows.
5. **Transaction**: if no transaction is active, EF starts one, so the whole save is atomic (see the Transactions page).
6. **Generated values**: identity, defaults, computed columns and `rowversion` values are read back (via `OUTPUT`) and written into your entity objects.
7. **Rows-affected check**: if an `UPDATE`/`DELETE` affects 0 rows, EF throws `DbUpdateConcurrencyException`.
8. **Accept changes**: states become `Unchanged` (or `Detached` for deleted), snapshots are reset.

### Generated values propagated back

The seed tables use explicit keys, so to see generated values define a small entity with an identity key:

```csharp
public class ClaimNote
{
    public int NoteId { get; set; }                  // IDENTITY by convention
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public required string Text { get; set; }
    public DateTime CreatedAtUtc { get; set; }       // default from SQL
}

// OnModelCreating
modelBuilder.Entity<ClaimNote>(b =>
{
    b.HasKey(n => n.NoteId);
    b.Property(n => n.Text).HasMaxLength(500);
    b.Property(n => n.CreatedAtUtc).HasDefaultValueSql("SYSUTCDATETIME()");
});
```

```csharp
var note = new ClaimNote { ClaimId = 1007, Text = "Discharge summary received" };
db.ClaimNotes.Add(note);
Console.WriteLine(note.NoteId);        // 0 before saving (a temporary value is tracked internally)
await db.SaveChangesAsync();
Console.WriteLine(note.NoteId);        // e.g. 1, read back from the database
Console.WriteLine(note.CreatedAtUtc);  // value produced by SYSUTCDATETIME()
```

```sql
INSERT INTO [ClaimNotes] ([ClaimId], [Text])
OUTPUT INSERTED.[NoteId], INSERTED.[CreatedAtUtc]
VALUES (@p0, @p1);
```

Note that `CreatedAtUtc` is left out of the `INSERT` because its CLR value is the default (`DateTime.MinValue`), so EF lets the database default apply.

## 3. Updating a Tracked Entity

Load, change, save. EF writes only the columns whose values differ from the snapshot.

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);   // Pending, 15000, NULL
claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 15000m;
await db.SaveChangesAsync();
```

```sql
UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1
WHERE [ClaimId] = @p2;
-- @p0=15000.00, @p1='Approved', @p2=1007
```

Setting a property to the **same** value it already has does not mark it modified; if nothing changed, `SaveChanges` sends no SQL and returns 0.

## 4. Updating Disconnected Entities

In a Web API, the entity is built from a request in a new context. Three options (the Change Tracking in Depth page explains the states behind them):

```csharp
public record UpdateClaimRequest(decimal Amount, decimal? ApprovedAmount, ClaimStatus Status);
```

**A. Load and copy (recommended default)**

```csharp
var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == id, ct);
if (claim is null) return Results.NotFound();
db.Entry(claim).CurrentValues.SetValues(req);   // property names must match
await db.SaveChangesAsync(ct);
```

**B. `Update` the whole entity**

```csharp
db.Claims.Update(fullClaimFromClient);   // every column written
await db.SaveChangesAsync(ct);
```

**C. Attach and mark specific properties**

```csharp
var claim = new Claim { ClaimId = id, Status = req.Status, ApprovedAmount = req.ApprovedAmount };
db.Attach(claim);
db.Entry(claim).Property(c => c.Status).IsModified = true;
db.Entry(claim).Property(c => c.ApprovedAmount).IsModified = true;
await db.SaveChangesAsync(ct);
```

| Approach | Round trips | Columns written | 404 handling | Business rule checks on current row | Risk |
| --- | --- | --- | --- | --- | --- |
| Load and copy | 2 (SELECT + UPDATE) | Only changed | Natural (`null`) | Yes | Low |
| `Update` | 1 | All | `DbUpdateConcurrencyException` | No | Overwrites unsent columns with defaults |
| Attach + `IsModified` | 1 | The ones you mark | `DbUpdateConcurrencyException` | No | Must list properties by hand |
| `ExecuteUpdateAsync` | 1 | The ones you set | Returns 0 rows | No (unless in the `Where`) | Bypasses tracker, interceptors |

The extra `SELECT` in load-and-copy is cheap (primary key seek) and buys validation, concurrency checks and auditing. Use the one-round-trip options when profiling shows it matters.

## 5. Deleting

**Tracked entity**

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1004);
db.Claims.Remove(claim);                 // Deleted
await db.SaveChangesAsync();             // DELETE FROM [Claims] WHERE [ClaimId] = @p0;
```

**Stub entity (no SELECT)**: only the key is needed to build the `DELETE`.

```csharp
db.Claims.Remove(new Claim { ClaimId = 1004 });
await db.SaveChangesAsync();             // throws DbUpdateConcurrencyException if 1004 does not exist
```

For an entity with `required` members (e.g. `Hospital`) you must still satisfy the compiler: `new Hospital { HospitalId = 4, Name = "", City = "" }`. `ExecuteDeleteAsync` (section 6) avoids stubs entirely.

**Cascade delete**

A required relationship (`Claim.PolicyId` is non-nullable) gets `DeleteBehavior.Cascade` by convention in the EF model. What happens depends on what is tracked and on the real database FK:

```csharp
var policy = await db.Policies.Include(p => p.Claims).SingleAsync(p => p.PolicyId == 2);
db.Policies.Remove(policy);
// Tracked claims 1003 and 1004 are marked Deleted immediately (CascadeDeleteTiming = Immediate)
await db.SaveChangesAsync();
```

```sql
DELETE FROM [Claims] WHERE [ClaimId] = @p0;
DELETE FROM [Claims] WHERE [ClaimId] = @p1;
DELETE FROM [Policies] WHERE [PolicyId] = @p2;
```

| Delete behavior | Tracked dependents | Database FK (from migrations) |
| --- | --- | --- |
| `Cascade` | Deleted by EF | `ON DELETE CASCADE` |
| `ClientCascade` | Deleted by EF | `NO ACTION` |
| `Restrict` / `NoAction` | Error if dependents tracked | `NO ACTION` |
| `SetNull` | FK set to NULL (optional FK only) | `ON DELETE SET NULL` |
| `ClientSetNull` (default for optional) | FK set to NULL by EF | `NO ACTION` |

The TechNotesDb script creates FKs **without** `ON DELETE CASCADE`. If you delete a policy without loading its claims, EF only sends `DELETE FROM Policies`, and SQL Server rejects it with an FK violation. Either load the dependents, delete them first, or let migrations create cascading FKs. Many teams use `Restrict` for business data and soft delete instead (see the Global Query Filters, Soft Delete & Multi-Tenancy page).

**Orphans**: removing a claim from `policy.Claims` (required FK) deletes it, because a claim cannot exist without a policy (`DeleteOrphansTiming`).

## 6. Bulk Operations: ExecuteUpdateAsync and ExecuteDeleteAsync (EF Core 7+)

These translate a LINQ query straight into one `UPDATE` or `DELETE`. No entities are loaded, nothing is tracked, and the statement runs **immediately** (not at `SaveChanges`).

**Auto-reject pending claims older than a cutoff**

```csharp
var cutoff = new DateOnly(2025, 10, 1);

int rejected = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending && c.ClaimDate < cutoff)
    .ExecuteUpdateAsync(s => s
        .SetProperty(c => c.Status, ClaimStatus.Rejected)
        .SetProperty(c => c.ApprovedAmount, 0m), ct);

Console.WriteLine(rejected);   // 1 (claim 1002, 2025-09-02; claim 1007 is after the cutoff)
```

Generated SQL (SQL Server, simplified):

```sql
UPDATE [c]
SET [c].[ApprovedAmount] = 0.0,
    [c].[Status] = 'Rejected'
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending' AND [c].[ClaimDate] < @cutoff;
```

**Set a column from another column**

```csharp
// Approve small pending claims in full
await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending && c.Amount <= 20000m)
    .ExecuteUpdateAsync(s => s
        .SetProperty(c => c.ApprovedAmount, c => c.Amount)
        .SetProperty(c => c.Status, ClaimStatus.Approved), ct);   // claim 1007 only: 1 row
```

**EF Core 10: regular lambda setters.** Before EF Core 10 the setter argument was an expression tree, so conditional setters required building expressions by hand. EF Core 10 also accepts a normal lambda (statement body), so you can use `if`. Treat the exact overload shape as something to check against your version:

```csharp
bool zeroApproved = true;
await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending && c.ClaimDate < cutoff)
    .ExecuteUpdateAsync(s =>
    {
        s.SetProperty(c => c.Status, ClaimStatus.Rejected);
        if (zeroApproved)
            s.SetProperty(c => c.ApprovedAmount, 0m);
    }, ct);
```

**Bulk delete**

```csharp
int deleted = await db.Claims
    .Where(c => c.Status == ClaimStatus.Rejected && c.ClaimDate < new DateOnly(2026, 1, 1))
    .ExecuteDeleteAsync(ct);    // 1 (claim 1004)
```

```sql
DELETE FROM [c]
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Rejected' AND [c].[ClaimDate] < '2026-01-01';
```

**Caveats**

- They bypass the change tracker: entities already tracked in the context keep their old values. Run them before loading, or `Clear()`/reload afterwards.
- `SaveChanges` interceptors, `SavingChanges` events, audit code in a `SaveChanges` override and soft-delete conversions do **not** run.
- Concurrency tokens are not checked automatically; add them to the `Where` yourself.
- Each call is its own statement (auto-committed) unless you start an explicit transaction.
- Global query filters **do** apply to the `Where` (a soft-deleted row is not updated unless you `IgnoreQueryFilters()`).
- Database cascades (`ON DELETE CASCADE`) still happen; EF's client-side cascade does not.

## 7. The SaveChanges Return Value

`SaveChanges` returns the number of **state entries written** to the database: inserted + updated + deleted entities (including owned/join entities).

```csharp
claim1007.Status = ClaimStatus.Approved;   // 1 update
db.Remove(new Claim { ClaimId = 1004 });   // 1 delete
db.Add(newClaimNote);                      // 1 insert
int n = await db.SaveChangesAsync();       // 3
```

- 0 means nothing was pending (not an error).
- It is not an "affected rows" count from SQL Server; database triggers or cascades do not add to it.
- `SaveChanges(acceptAllChangesOnSuccess: false)` leaves states as they were after saving, so you can retry within a distributed transaction and call `ChangeTracker.AcceptAllChanges()` yourself. Rarely needed.

## 8. SaveChangesAsync and Cancellation

Always use `SaveChangesAsync` in web apps so the request thread is released while SQL Server works.

```csharp
app.MapPut("/api/claims/{id:int}/approve", async (int id, ClaimsDbContext db, CancellationToken ct) =>
{
    var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return Results.NotFound();
    claim.Status = ClaimStatus.Approved;
    claim.ApprovedAmount = claim.Amount;
    await db.SaveChangesAsync(ct);
    return Results.NoContent();
});
```

- If the token is cancelled before or during the save, EF throws `OperationCanceledException` and the transaction is rolled back, so the database is not left half-written.
- If cancellation arrives after SQL Server committed but before the response, the change *is* saved while the caller sees an exception. For writes that must not be "maybe done", consider not passing the request-aborted token (or pass `CancellationToken.None`) and make the operation idempotent.
- Do not run two async operations on the same context in parallel (`Task.WhenAll` over one `db`); a `DbContext` is not thread-safe and throws "A second operation was started on this context instance".

## 9. Batching Settings (MaxBatchSize)

EF groups multiple commands into one round trip. Defaults are tuned per provider; for SQL Server the maximum batch is 42 statements and very small saves are not batched (a minimum batch size of about 4). Treat both numbers as version-dependent defaults rather than guarantees.

```csharp
options.UseSqlServer(
    builder.Configuration.GetConnectionString("TechNotesDb"),
    sql =>
    {
        sql.MaxBatchSize(100);   // more statements per round trip
        sql.MinBatchSize(1);     // batch even 2 statements
    });
```

- Bigger batches mean fewer round trips but larger parameter lists (SQL Server allows about 2,100 parameters per command; EF splits batches to stay under it).
- `MaxBatchSize(1)` disables batching, useful when debugging which statement failed.
- For inserts of tens of thousands of rows, batching still sends one parameterized `INSERT` per row; use `SqlBulkCopy` or a bulk library instead (see the SQL section's "SQL Server from C#" page).

## 10. Common Mistakes

| Mistake | Symptom | Fix |
| --- | --- | --- |
| `Update()` with a partially filled object | Columns overwritten with `0`/`NULL`/`0001-01-01`, FK errors | Load and copy, or `Attach` + `IsModified` |
| Setting a navigation to a new object for an existing row | Duplicate key / unexpected `INSERT` of a hospital | Set the FK (`HospitalId = 4`) or attach the existing entity |
| Forgetting `SaveChanges` | No error, nothing saved | Always call `SaveChangesAsync` at the end of the unit of work |
| Calling `SaveChanges` inside a loop | One round trip and transaction per row | Add all, then save once (or in chunks) |
| `ExecuteUpdate` then reading a tracked entity | Stale values in memory | Run bulk ops first, or `Clear()`/`ReloadAsync()` |
| Expecting audit/soft-delete logic to run for `ExecuteDelete` | Hard deletes, no audit rows | Use tracked deletes, or replicate the logic in the bulk call |
| Deleting a principal with unloaded children and `NO ACTION` FKs | SQL error 547 (FK conflict) | Load/delete children, cascade FK, or soft delete |
| Stub delete of a non-existent key | `DbUpdateConcurrencyException` | Catch and map to 404, or use `ExecuteDeleteAsync` and check 0 |
| Long-lived context reused across requests | Growing tracker, stale data, memory | Scoped/short-lived contexts, `Clear()` in batch jobs |
| Parallel operations on one context | "A second operation was started..." | Await sequentially or use separate contexts |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `Add`/`AddRange` mark entities `Added`; graphs are inserted together and FKs are fixed up from navigations.
- `SaveChanges` detects changes, orders commands by FK dependencies, batches them, wraps them in a transaction and reads generated values back.
- Tracked updates write only changed columns; no changes means no SQL.
- For disconnected updates prefer load-and-copy with `CurrentValues.SetValues`; `Update` writes every column.
- Stub entities delete without a `SELECT`; deleting a missing key throws `DbUpdateConcurrencyException`.
- EF's cascade only touches tracked dependents; the database FK decides the rest.
- `ExecuteUpdateAsync`/`ExecuteDeleteAsync` (EF Core 7+) run immediately, bypass the tracker and `SaveChanges` logic, but respect query filters.
- EF Core 10 lets `ExecuteUpdateAsync` take a regular lambda so setters can be conditional.
- `SaveChanges` returns the number of entities written.

**Cheat sheet**

```csharp
db.Add(e); db.AddRange(a, b);                          // INSERT on save
db.Policies.Add(policyWithClaims);                     // graph insert
claim.Status = ClaimStatus.Approved;                   // tracked update
db.Entry(claim).CurrentValues.SetValues(dto);          // copy DTO
db.Update(e);                                          // all columns modified
db.Attach(e); db.Entry(e).Property(x => x.Status).IsModified = true;
db.Remove(e); db.Remove(new Claim { ClaimId = 1004 }); // tracked / stub delete
int n = await db.SaveChangesAsync(ct);                 // entities written
await q.ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Rejected), ct);
await q.ExecuteDeleteAsync(ct);
o.UseSqlServer(cs, sql => sql.MaxBatchSize(100));
```

**Checklist**

- [ ] Insert claim 1008 and read the generated `INSERT`
- [ ] Insert POL-1005 for patient 105 with two claims in one `SaveChanges` and confirm it returns 3
- [ ] Add an identity-keyed `ClaimNote` and see the key read back via `OUTPUT`
- [ ] Update claim 1007 while tracked and confirm only changed columns appear
- [ ] Implement PUT with load-and-copy and with `Attach` + `IsModified`
- [ ] Delete claim 1004 with a stub entity
- [ ] Try deleting policy 2 without loading claims and observe the FK error
- [ ] Auto-reject old pending claims with `ExecuteUpdateAsync` (expect 1 row)
- [ ] Set `MaxBatchSize(1)` and compare round trips in the log

**Interview questions (short answers)**

1. **What does `Add` do?** Marks the entity (and reachable new entities) `Added`; the `INSERT` happens at `SaveChanges`.
2. **What steps does `SaveChanges` perform?** DetectChanges, build and order commands, batch them, run in a transaction, read generated values, accept changes.
3. **How does EF order inserts for a policy and its claims?** Topologically by FK: the policy first, then the claims.
4. **How do identity values get back into your objects?** EF uses `OUTPUT INSERTED.[Id]` and writes the value into the entity.
5. **Which columns does a tracked update write?** Only properties whose values differ from the snapshot.
6. **Why prefer load-and-copy for a PUT?** It handles 404s, validates against the current row, writes only changed columns and supports concurrency tokens.
7. **What is a stub delete?** Attaching an object with just the key and removing it, avoiding a `SELECT`.
8. **Does EF cascade-delete children that are not loaded?** No; only the database FK (`ON DELETE CASCADE`) can do that.
9. **What are `ExecuteUpdateAsync`/`ExecuteDeleteAsync`?** EF Core 7+ set-based operations that run one SQL statement immediately without loading or tracking.
10. **What do bulk operations skip?** Change tracking, `SaveChanges` interceptors/overrides and automatic concurrency checks; query filters still apply.
11. **What changed for `ExecuteUpdateAsync` in EF Core 10?** It accepts a regular lambda, so setters can be added conditionally.
12. **What does `SaveChanges` return?** The number of entities written (inserted, updated, deleted).
13. **What happens if `SaveChangesAsync` is cancelled midway?** It throws `OperationCanceledException` and the transaction rolls back.
14. **What does `MaxBatchSize` control?** The maximum number of statements EF sends per round trip.
15. **Why not call `SaveChanges` inside a loop?** Each call is a separate round trip and transaction; save once after the loop or in chunks.
