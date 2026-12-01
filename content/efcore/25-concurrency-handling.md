# Concurrency Handling

What happens when two users change the same row at the same time, and how EF Core detects it: the lost-update problem, optimistic vs pessimistic concurrency, `rowversion` and other concurrency tokens, resolving `DbUpdateConcurrencyException`, returning `409 Conflict` from an API, pessimistic locks with raw SQL, testing and retrying.

## 1. The Lost-Update Problem

Claim 1007 (Kavya Nair, City Care, 15,000, `Pending`) is open on two claims officers' screens.

```mermaid
sequenceDiagram
    participant A as Officer Kabir
    participant DB as SQL Server
    participant B as Officer Meera
    A->>DB: SELECT claim 1007 (Pending, ApprovedAmount NULL)
    B->>DB: SELECT claim 1007 (Pending, ApprovedAmount NULL)
    A->>DB: UPDATE Status = Approved, ApprovedAmount = 15000
    B->>DB: UPDATE Status = Rejected, ApprovedAmount = 0
    Note over DB: Final row: Rejected, 0. Kabir's approval is silently lost.
```

Without concurrency control EF generates `UPDATE [Claims] SET ... WHERE [ClaimId] = @p`, and the last writer wins. Nobody gets an error; Kabir believes the claim is approved. Worse variants: a reviewer edits `Amount` while another approves the old amount.

## 2. Optimistic vs Pessimistic Concurrency

| | Optimistic | Pessimistic |
| --- | --- | --- |
| Idea | Assume conflicts are rare; detect them at write time | Prevent conflicts by locking the row when reading |
| Mechanism | Concurrency token in the `WHERE` of `UPDATE`/`DELETE` | `UPDLOCK`/`HOLDLOCK` hints, `SELECT ... FOR UPDATE` equivalents, higher isolation |
| Locks held | Only during the `UPDATE` statement | From read until commit |
| Works across HTTP requests | Yes (token travels to the client and back) | No (locks cannot outlive the transaction/request) |
| On conflict | `DbUpdateConcurrencyException`; you decide (retry, merge, 409) | Second reader waits (blocking) or deadlocks |
| Scalability | High | Lower; blocking under load |
| EF Core support | Built in (`[Timestamp]`, `IsConcurrencyToken`) | Raw SQL only |
| Use for | Web APIs, UIs, most business data | Short critical sections inside one transaction (counters, allocation) |

EF Core's built-in approach is optimistic. Use pessimistic locking only for short, server-side read-modify-write sequences where waiting is acceptable.

## 3. rowversion Concurrency Tokens

A SQL Server `rowversion` column is an 8-byte value the database changes automatically on every insert and update of the row. It is the best general-purpose token.

```csharp
public class Claim
{
    // ...existing properties
    [Timestamp]                                  // data annotation
    public byte[] RowVersion { get; set; } = [];
}

// or Fluent API in ClaimConfiguration
b.Property(c => c.RowVersion).IsRowVersion();
```

```bash
dotnet ef migrations add AddClaimRowVersion --project ClaimsData --startup-project ClaimsData.Playground
dotnet ef database update --project ClaimsData --startup-project ClaimsData.Playground
```

```sql
ALTER TABLE [Claims] ADD [RowVersion] rowversion NOT NULL;
```

`IsRowVersion()` configures three things: the property is a concurrency token, its value is generated on add and update, and the store type is `rowversion`.

Now the approval:

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);   // RowVersion e.g. 0x00000000000007D3
claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 15000m;
await db.SaveChangesAsync();
```

Generated SQL (SQL Server, simplified):

```sql
SET NOCOUNT ON;
UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1
OUTPUT INSERTED.[RowVersion]
WHERE [ClaimId] = @p2 AND [RowVersion] = @p3;
-- @p3 = original RowVersion loaded with the entity
```

- If the row still has the original version, one row is updated and the **new** `RowVersion` is read back into the entity.
- If someone else updated it in between, the version no longer matches, **zero rows** are affected, and EF throws `DbUpdateConcurrencyException`.
- `DELETE` statements get the same extra predicate.

Replaying the story: Kabir saves first and succeeds; Meera's `UPDATE` matches 0 rows and she gets an exception instead of silently overwriting.

## 4. Concurrency Tokens on Regular Columns

Without a `rowversion` column (legacy schema, other databases), mark one or more ordinary columns as tokens. EF then includes their **original** values in the `WHERE`.

```csharp
b.Property(c => c.Status).IsConcurrencyToken();
// or [ConcurrencyCheck] on the property
```

```sql
UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1
WHERE [ClaimId] = @p2 AND [Status] = @p3;     -- @p3 = 'Pending' (original)
```

Trade-offs:

- Only protects against changes to the token columns. If Meera changed `Amount` but not `Status`, Kabir's update still succeeds. That may be exactly what you want ("only one person may move a claim out of Pending").
- You can mark several columns, but the `WHERE` grows.
- An application-managed version (`int Version` incremented in `SaveChanges`, or a `Guid` regenerated on each save) is the portable alternative to `rowversion`:

```csharp
b.Property(c => c.Version).IsConcurrencyToken();

// in a SaveChanges override or interceptor
foreach (var e in ChangeTracker.Entries<Claim>().Where(e => e.State == EntityState.Modified))
    e.Entity.Version++;
```

## 5. Handling DbUpdateConcurrencyException

The exception's `Entries` list contains the `EntityEntry` objects whose save failed. For each, you can read three sets of values:

| Values | Where from | Meaning |
| --- | --- | --- |
| `entry.CurrentValues` | Your entity | What you are trying to save |
| `entry.OriginalValues` | Snapshot | What you read originally (including the old token) |
| `await entry.GetDatabaseValuesAsync()` | New `SELECT` | What the database has now (`null` if the row was deleted) |

The fix is always: update `OriginalValues` (especially the token) to the database values, so the next `UPDATE` matches, after deciding which values should win.

**Store wins (discard my changes)**

```csharp
catch (DbUpdateConcurrencyException ex)
{
    foreach (var entry in ex.Entries)
        await entry.ReloadAsync(ct);   // current + original = database values; state Unchanged
    // show the user the fresh data
}
```

**Client wins (overwrite theirs)**

```csharp
catch (DbUpdateConcurrencyException ex)
{
    foreach (var entry in ex.Entries)
    {
        var dbValues = await entry.GetDatabaseValuesAsync(ct);
        if (dbValues is null) throw new InvalidOperationException("Claim was deleted.");
        entry.OriginalValues.SetValues(dbValues);   // new token in WHERE; my current values stay
    }
    await db.SaveChangesAsync(ct);                  // may throw again if another change happened
}
```

**Merge (decide per property)**

```csharp
catch (DbUpdateConcurrencyException ex)
{
    var entry = ex.Entries.Single();
    var proposed = entry.CurrentValues;
    var original = entry.OriginalValues;
    var database = await entry.GetDatabaseValuesAsync(ct)
                   ?? throw new InvalidOperationException("Claim 1007 was deleted.");

    foreach (var property in proposed.Properties)
    {
        var mine   = proposed[property];
        var theirs = database[property];
        var before = original[property];

        bool iChanged    = !Equals(mine, before);
        bool theyChanged = !Equals(theirs, before);

        if (theyChanged && !iChanged)
            proposed[property] = theirs;            // keep their edit
        else if (theyChanged && iChanged && property.Name == nameof(Claim.Status))
            throw new ConflictException("Status was changed by someone else.");   // business decision
        // iChanged only: keep mine
    }

    entry.OriginalValues.SetValues(database);      // refresh token
    await db.SaveChangesAsync(ct);
}
```

(`byte[]` tokens compare by reference with `Equals`; skip the `RowVersion` property in the loop or compare with `SequenceEqual`.)

| Strategy | Result for claim 1007 when Meera saves second | When to use |
| --- | --- | --- |
| Store wins | Meera's rejection discarded, she sees "Approved" | Default for UIs: show fresh data and let the user redo |
| Client wins | Rejection overwrites approval | Rarely; only when the latest write is always right |
| Merge | Non-overlapping edits combined, overlapping ones rejected | Forms with many independent fields |
| Fail with 409 | API returns conflict, client reloads | Web APIs (next section) |

## 6. Returning 409 Conflict from an API and Using ETags

In an API the round trip spans two HTTP requests, so the client must send back the token it read. Expose `RowVersion` as a Base64 string (or as an ETag header).

```csharp
public record ClaimDto(int ClaimId, decimal Amount, decimal? ApprovedAmount, string Status, string RowVersion);
public record ApproveClaimRequest(decimal ApprovedAmount, string RowVersion);

app.MapPut("/api/claims/{id:int}/approve", async (int id, ApproveClaimRequest req, ClaimsDbContext db, CancellationToken ct) =>
{
    var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return Results.NotFound();

    // Tell EF which version the client saw, not the one we just loaded
    db.Entry(claim).Property(c => c.RowVersion).OriginalValue = Convert.FromBase64String(req.RowVersion);

    claim.Status = ClaimStatus.Approved;
    claim.ApprovedAmount = req.ApprovedAmount;

    try
    {
        await db.SaveChangesAsync(ct);
        return Results.Ok(new { rowVersion = Convert.ToBase64String(claim.RowVersion) });
    }
    catch (DbUpdateConcurrencyException)
    {
        return Results.Problem(
            statusCode: StatusCodes.Status409Conflict,
            title: "Concurrency conflict",
            detail: $"Claim {id} was modified by someone else. Reload and try again.");
    }
});
```

Setting `OriginalValue` is the crucial line. Without it, EF compares against the version it just loaded milliseconds ago, which hides the conflict that happened while the user was looking at the form.

```text
PUT /api/claims/1007/approve  { "approvedAmount": 15000, "rowVersion": "AAAAAAAAB9M=" }  -> 200 OK  { "rowVersion": "AAAAAAAAB9Q=" }
PUT /api/claims/1007/approve  { "approvedAmount": 12000, "rowVersion": "AAAAAAAAB9M=" }  -> 409 Conflict
```

**ETags.** The HTTP-native version: return `ETag: "AAAAAAAAB9M="` on GET, require `If-Match` on PUT/PATCH/DELETE, and respond `412 Precondition Failed` when it no longer matches (`428 Precondition Required` if the header is missing). The Web API section's Caching page ("ETags and Conditional Requests") shows the full implementation; the EF part is identical: copy the If-Match value into `OriginalValue`.

## 7. Pessimistic Locking with Raw SQL

Sometimes you want the second caller to **wait** rather than fail, inside a single server-side transaction, e.g. allocating the next payment batch number or decrementing a policy's remaining sum insured. EF has no locking API, but `FromSql` plus a table hint inside a transaction works on SQL Server.

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);

var claim = await db.Claims
    .FromSql($"SELECT * FROM Claims WITH (UPDLOCK, ROWLOCK) WHERE ClaimId = {claimId}")
    .SingleAsync(ct);                       // second caller blocks here until we commit

if (claim.Status != ClaimStatus.Pending)
    throw new InvalidOperationException($"Claim {claimId} is already {claim.Status}.");

claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = claim.Amount;
await db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);                   // lock released
```

Generated SQL (SQL Server, simplified):

```sql
SELECT [c].[ClaimId], [c].[Amount], ... FROM (
    SELECT * FROM Claims WITH (UPDLOCK, ROWLOCK) WHERE ClaimId = @p0
) AS [c]
```

- `UPDLOCK` takes an update lock that other `UPDLOCK` readers wait for, avoiding the classic deadlock of two shared locks both trying to upgrade. `ROWLOCK` asks for row granularity. Add `HOLDLOCK` (serializable range lock) if you must also block inserts of matching rows.
- It **must** run inside a transaction; otherwise the lock is released as soon as the `SELECT` finishes.
- Keep the transaction tiny and never hold it across user think time or HTTP calls.
- Alternatives that avoid locks: a conditional update (`ExecuteUpdateAsync` with `Where(c => c.Status == ClaimStatus.Pending)` and check the row count) or `sp_getapplock` for named application locks.

```csharp
int changed = await db.Claims
    .Where(c => c.ClaimId == 1007 && c.Status == ClaimStatus.Pending)
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Approved)
                              .SetProperty(c => c.ApprovedAmount, c => c.Amount), ct);
if (changed == 0) { /* someone else got there first */ }
```

See the SQL section's "Isolation Levels, Locking & Deadlocks" page for lock types and deadlock analysis.

## 8. Testing Concurrency

Simulate two users with **two contexts** against a real SQL Server (`rowversion` generation is a database feature; the in-memory provider and SQLite do not behave the same way, so use LocalDB or Testcontainers).

```csharp
[Fact]
public async Task Second_approval_of_same_version_throws()
{
    await using var kabir = CreateContext();
    await using var meera = CreateContext();

    var c1 = await kabir.Claims.SingleAsync(c => c.ClaimId == 1007);
    var c2 = await meera.Claims.SingleAsync(c => c.ClaimId == 1007);   // same RowVersion

    c1.Status = ClaimStatus.Approved; c1.ApprovedAmount = 15000m;
    await kabir.SaveChangesAsync();                                     // succeeds, version changes

    c2.Status = ClaimStatus.Rejected; c2.ApprovedAmount = 0m;
    await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => meera.SaveChangesAsync());
}
```

Also test the API path: GET to capture the version, change the row behind the API's back (`ExecuteUpdateAsync` from the test), then PUT with the old version and assert `409`. Run each test in a transaction that is rolled back, or reset the seed data, so tests stay independent.

## 9. Retry Patterns

Some conflicts can be resolved automatically, typically for server-side operations where no human needs to see the data (counters, status transitions with rules).

```csharp
public async Task<bool> TryApproveAsync(int claimId, CancellationToken ct, int maxAttempts = 3)
{
    for (var attempt = 1; attempt <= maxAttempts; attempt++)
    {
        var claim = await db.Claims.SingleAsync(c => c.ClaimId == claimId, ct);
        if (claim.Status != ClaimStatus.Pending) return false;          // rule re-checked on fresh data

        claim.Status = ClaimStatus.Approved;
        claim.ApprovedAmount = claim.Amount;
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateConcurrencyException) when (attempt < maxAttempts)
        {
            db.ChangeTracker.Clear();                                    // reload on next attempt
            await Task.Delay(TimeSpan.FromMilliseconds(50 * attempt), ct);   // small backoff
        }
    }
    return false;
}
```

- Re-read and **re-apply the business rule** on each attempt; blindly reapplying old values is just "client wins".
- Cap the attempts and back off; a hot row needs a design change, not infinite retries.
- Do not auto-retry user edits; return 409 and let the person decide.
- Concurrency conflicts are not transient errors, so `EnableRetryOnFailure` does not retry them.
- Polly (`Microsoft.Extensions.Resilience`) can express the same policy if you already use it.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Without a token, concurrent updates silently overwrite each other (last writer wins).
- EF Core uses optimistic concurrency: the token's original value goes into the `WHERE`; 0 rows affected throws `DbUpdateConcurrencyException`.
- `rowversion` via `[Timestamp]` or `IsRowVersion()` is the best token on SQL Server; the new value is read back with `OUTPUT`.
- `IsConcurrencyToken()`/`[ConcurrencyCheck]` protects specific columns only.
- Resolve with store wins (`ReloadAsync`), client wins (`OriginalValues.SetValues(dbValues)`), or a merge using `GetDatabaseValuesAsync`.
- In APIs, round-trip the token and set `Property(...).OriginalValue` to the client's value, then return 409 (or 412 with ETags).
- Pessimistic locking needs raw SQL hints (`UPDLOCK, ROWLOCK`) inside a short transaction.
- Test with two contexts on a real SQL Server; retry only server-side operations, re-checking rules each time.

**Cheat sheet**

```csharp
[Timestamp] public byte[] RowVersion { get; set; } = [];
b.Property(c => c.RowVersion).IsRowVersion();
b.Property(c => c.Status).IsConcurrencyToken();          // or [ConcurrencyCheck]
db.Entry(claim).Property(c => c.RowVersion).OriginalValue = Convert.FromBase64String(dto.RowVersion);
try { await db.SaveChangesAsync(ct); }
catch (DbUpdateConcurrencyException ex)
{
    var entry  = ex.Entries.Single();
    var dbVals = await entry.GetDatabaseValuesAsync(ct);  // null = deleted
    await entry.ReloadAsync(ct);                          // store wins
    entry.OriginalValues.SetValues(dbVals!);              // client wins (then save again)
}
db.Claims.FromSql($"SELECT * FROM Claims WITH (UPDLOCK, ROWLOCK) WHERE ClaimId = {id}")  // in a tx
```

**Checklist**

- [ ] Reproduce the lost update on claim 1007 with two contexts and no token
- [ ] Add `RowVersion` with `[Timestamp]`, migrate, and read the generated `UPDATE ... WHERE ... AND [RowVersion] = @p`
- [ ] Make the second save throw `DbUpdateConcurrencyException`
- [ ] Implement store wins, client wins and a merge
- [ ] Try `IsConcurrencyToken()` on `Status` and observe which edits still succeed
- [ ] Build a PUT endpoint that sets `OriginalValue` from the request and returns 409
- [ ] Lock a claim with `UPDLOCK, ROWLOCK` inside a transaction and watch a second session block
- [ ] Write an integration test with two contexts

**Interview questions (short answers)**

1. **What is a lost update?** Two users read the same row and the later write silently overwrites the earlier one.
2. **Optimistic vs pessimistic concurrency?** Optimistic detects conflicts at write time with a token; pessimistic prevents them by locking rows on read.
3. **How does EF Core detect a conflict?** It adds the token's original value to the `UPDATE`/`DELETE` `WHERE`; if 0 rows are affected it throws `DbUpdateConcurrencyException`.
4. **What is `rowversion`?** An 8-byte SQL Server value that changes automatically on every row update; mapped with `[Timestamp]` or `IsRowVersion()`.
5. **`IsRowVersion()` vs `IsConcurrencyToken()`?** `IsRowVersion` is a database-generated token on every change; `IsConcurrencyToken` makes an ordinary column part of the check.
6. **How do you implement "store wins"?** `ReloadAsync()` the failed entries and show the fresh data.
7. **How do you implement "client wins"?** Set `OriginalValues` to `GetDatabaseValuesAsync()` results and save again.
8. **What does `GetDatabaseValuesAsync` return for a deleted row?** `null`.
9. **Why set `OriginalValue` from the request in an API?** So EF compares against the version the client saw, not the one just loaded.
10. **Which status code for a conflict?** 409 Conflict, or 412 Precondition Failed when using `If-Match` ETags.
11. **Does EF Core support pessimistic locking?** Not directly; use raw SQL hints like `UPDLOCK, ROWLOCK` inside a transaction.
12. **Why must the locking query be inside a transaction?** Otherwise the lock is released when the `SELECT` statement ends.
13. **Does `EnableRetryOnFailure` retry concurrency conflicts?** No; they are not transient errors.
14. **How do you test concurrency?** Two contexts load the same row, both save; assert the second throws, against a real SQL Server.
15. **Do `ExecuteUpdateAsync` calls check concurrency tokens?** Not automatically; include the condition in the `Where` and check the returned row count.
