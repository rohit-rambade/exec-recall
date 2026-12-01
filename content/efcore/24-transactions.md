# Transactions

How EF Core groups writes into all-or-nothing units: the implicit transaction in every `SaveChanges`, explicit transactions across several operations, savepoints, isolation levels, sharing a transaction with Dapper or ADO.NET, `TransactionScope`, and how retrying execution strategies change the way you write transactional code.

For the database side (ACID, `@@TRANCOUNT`, `XACT_ABORT`, locks and isolation behaviour) see the SQL section's "Transactions & ACID" and "Isolation Levels, Locking & Deadlocks" pages.

## 1. SaveChanges Is Already Transactional

If no transaction is active, each `SaveChanges` call starts one, runs all its commands, and commits. If any command fails, everything in that call is rolled back.

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);
claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 15000m;
db.ClaimNotes.Add(new ClaimNote { ClaimId = 1007, Text = "Approved in full" });

await db.SaveChangesAsync();   // UPDATE + INSERT in one transaction
```

```text
BEGIN TRANSACTION (implicit, started by EF)
  UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1 WHERE [ClaimId] = @p2;
  INSERT INTO [ClaimNotes] ([ClaimId], [Text]) OUTPUT INSERTED.[NoteId] ... VALUES (@p3, @p4);
COMMIT
```

So the first rule: **if all your changes can go through one `SaveChanges`, you do not need an explicit transaction.** Put them in the tracker and save once.

You need an explicit transaction when the unit of work spans:

- several `SaveChanges` calls (e.g. you need a generated id from the first save),
- `SaveChanges` plus `ExecuteUpdateAsync`/`ExecuteDeleteAsync` or raw SQL (`ExecuteSqlAsync`),
- EF plus Dapper/ADO.NET on the same connection,
- reads that must be consistent with the writes (higher isolation level or locks).

The implicit transaction can be turned off with `db.Database.AutoTransactionBehavior = AutoTransactionBehavior.Never` (EF Core 7+; older versions used `AutoTransactionsEnabled = false`). Almost never a good idea.

## 2. Explicit Transactions: Settling a Claim

Settling claim 1003 (Approved, 30000) means two things must happen together: the claim becomes `Settled`, and a payment row is written. The payment table uses an identity key, defined for this page:

```csharp
public class ClaimPayment
{
    public int PaymentId { get; set; }                  // IDENTITY
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public decimal Amount { get; set; }                 // HasPrecision(12, 2)
    public required string Reference { get; set; }      // bank reference
    public DateTime PaidAtUtc { get; set; }
}
```

Suppose the business rule says "write the payment, get its `PaymentId`, call the bank API with it, then mark the claim settled". That needs two saves, so wrap them:

```csharp
public async Task SettleClaimAsync(int claimId, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);
    try
    {
        var claim = await db.Claims.SingleAsync(c => c.ClaimId == claimId, ct);
        if (claim.Status != ClaimStatus.Approved)
            throw new InvalidOperationException($"Claim {claimId} is {claim.Status}, not Approved.");

        var payment = new ClaimPayment
        {
            ClaimId = claimId, Amount = claim.ApprovedAmount!.Value,
            Reference = "PENDING", PaidAtUtc = DateTime.UtcNow
        };
        db.ClaimPayments.Add(payment);
        await db.SaveChangesAsync(ct);              // save 1: PaymentId now known

        payment.Reference = $"PAY-{payment.PaymentId:D6}";
        claim.Status = ClaimStatus.Settled;
        await db.SaveChangesAsync(ct);              // save 2

        await tx.CommitAsync(ct);
    }
    catch
    {
        await tx.RollbackAsync(ct);                 // optional: disposing an uncommitted tx rolls back
        throw;
    }
}
```

```text
BEGIN TRANSACTION
  SELECT ... FROM [Claims] WHERE [ClaimId] = 1003
  INSERT INTO [ClaimPayments] ... OUTPUT INSERTED.[PaymentId] ...      -- PaymentId = 1
  UPDATE [ClaimPayments] SET [Reference] = 'PAY-000001' WHERE [PaymentId] = 1
  UPDATE [Claims] SET [Status] = 'Settled' WHERE [ClaimId] = 1003
COMMIT
```

Key facts:

- `BeginTransactionAsync` returns an `IDbContextTransaction`; every EF operation on that context (queries, `SaveChanges`, `ExecuteUpdate`, `ExecuteSql`) enlists automatically.
- Disposing without `CommitAsync` rolls back, so `await using` alone is enough for the failure path. The explicit `RollbackAsync` makes intent obvious.
- After a rollback, the **change tracker is not rolled back**. Entities saved by the first `SaveChanges` are `Unchanged` in memory but not in the database. Throw away the context (or `ChangeTracker.Clear()`) after a failed transaction.
- Only one transaction per context at a time; `BeginTransaction` while one is active throws.
- Keep transactions short. Do not call slow external services (the bank API in the story above) while holding locks if you can avoid it; an outbox table written in the same transaction is the usual alternative.

## 3. Savepoints

A savepoint is a marker inside a transaction you can roll back to without abandoning the whole transaction.

**Automatic savepoints (EF Core 5+).** When you call `SaveChanges` inside a transaction you started, EF creates a savepoint before saving. If the save fails, EF rolls back to that savepoint, so the earlier work in the transaction is still intact and you can decide what to do.

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);

db.Add(new ClaimNote { ClaimId = 1003, Text = "Payment initiated" });
await db.SaveChangesAsync(ct);                         // OK

try
{
    db.Add(new Claim { ClaimId = 1003, PolicyId = 2, HospitalId = 1,
        ClaimDate = new DateOnly(2025, 12, 5), Amount = 1000m, Status = ClaimStatus.Pending });
    await db.SaveChangesAsync(ct);                     // fails: duplicate key 1003
}
catch (DbUpdateException)
{
    // EF already rolled back to its internal savepoint; the note insert is still part of tx
    db.ChangeTracker.Clear();
}

await tx.CommitAsync(ct);                              // note committed, bad claim not
```

```sql
SAVE TRANSACTION [__EFSavePoint];
INSERT INTO [Claims] (...) VALUES (...);        -- PK violation
ROLLBACK TRANSACTION [__EFSavePoint];
```

**Manual savepoints**

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);

claim1007.Status = ClaimStatus.Approved;
await db.SaveChangesAsync(ct);

await tx.CreateSavepointAsync("BeforePayment", ct);
try
{
    db.ClaimPayments.Add(payment);
    await db.SaveChangesAsync(ct);
}
catch (DbUpdateException)
{
    await tx.RollbackToSavepointAsync("BeforePayment", ct);   // undo only the payment
}
await tx.CommitAsync(ct);
```

`ReleaseSavepointAsync` also exists, but SQL Server has no "release savepoint" statement, so it is a no-op there. Savepoints are incompatible with MARS (`MultipleActiveResultSets=True`); EF skips automatic savepoints and warns when MARS is on.

## 4. Isolation Levels

`BeginTransactionAsync` accepts a `System.Data.IsolationLevel`. The default for SQL Server is `ReadCommitted`.

```csharp
using System.Data;

await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Snapshot, ct);
var pendingTotal = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .SumAsync(c => c.Amount, ct);                  // 135000 (1002 + 1007), from a consistent snapshot
var pendingCount = await db.Claims.CountAsync(c => c.Status == ClaimStatus.Pending, ct);   // 2
await tx.CommitAsync(ct);
```

`Snapshot` requires the database option to be enabled once:

```sql
ALTER DATABASE TechNotesDb SET ALLOW_SNAPSHOT_ISOLATION ON;
```

| Isolation level | Dirty reads | Non-repeatable reads | Phantoms | Typical EF use |
| --- | --- | --- | --- | --- |
| `ReadUncommitted` | Yes | Yes | Yes | Avoid (same as `NOLOCK`) |
| `ReadCommitted` (default) | No | Yes | Yes | Normal CRUD |
| `RepeatableRead` | No | No | Yes | Read-then-update of the same rows |
| `Serializable` | No | No | No | Check-then-insert ranges ("no other claim for this policy today") |
| `Snapshot` | No | No | No (version-based) | Consistent reports without blocking writers |

Higher levels hold more locks for longer and increase deadlock risk. For most "two users update the same row" problems, optimistic concurrency (see the Concurrency Handling page) is a better tool than raising the isolation level. Many teams also turn on `READ_COMMITTED_SNAPSHOT` at the database level so ordinary reads do not block writers.

## 5. Sharing a Transaction with Dapper or ADO.NET

**EF owns the transaction, Dapper joins it.** Use the context's connection and the underlying `DbTransaction`:

```csharp
using Dapper;
using Microsoft.EntityFrameworkCore.Storage;   // GetDbTransaction()

await using var tx = await db.Database.BeginTransactionAsync(ct);

var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1003, ct);
claim.Status = ClaimStatus.Settled;
await db.SaveChangesAsync(ct);

var conn = db.Database.GetDbConnection();     // already open because the tx is active
await conn.ExecuteAsync(
    "INSERT INTO ClaimPayments (ClaimId, Amount, Reference, PaidAtUtc) VALUES (@ClaimId, @Amount, @Ref, SYSUTCDATETIME())",
    new { ClaimId = 1003, Amount = 30000m, Ref = "PAY-DAPPER-1" },
    transaction: tx.GetDbTransaction());       // must pass it, or SQL Server throws

await tx.CommitAsync(ct);
```

If you forget `transaction:`, SqlClient throws "ExecuteNonQuery requires the command to have a transaction when the connection assigned to the command is in a pending local transaction".

**ADO.NET owns the transaction, EF joins it.** Give the context the existing connection and call `UseTransaction`:

```csharp
await using var conn = new SqlConnection(connectionString);
await conn.OpenAsync(ct);
await using var sqlTx = (SqlTransaction)await conn.BeginTransactionAsync(ct);

await using (var cmd = new SqlCommand(
    "UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003", conn, sqlTx))
{
    await cmd.ExecuteNonQueryAsync(ct);
}

var options = new DbContextOptionsBuilder<ClaimsDbContext>()
    .UseSqlServer(conn)                       // reuse the open connection
    .Options;
await using (var db = new ClaimsDbContext(options))
{
    await db.Database.UseTransactionAsync(sqlTx, ct);
    db.ClaimNotes.Add(new ClaimNote { ClaimId = 1003, Text = "Settled via batch job" });
    await db.SaveChangesAsync(ct);
}

await sqlTx.CommitAsync(ct);
```

When EF is given an external connection, it does not dispose or close it; you own its lifetime. `db.Database.CurrentTransaction` tells you whether a transaction is active.

## 6. TransactionScope and Its Async Caveats

`System.Transactions.TransactionScope` creates an *ambient* transaction that any connection opened inside it enlists in automatically, including EF contexts.

```csharp
using System.Transactions;

var txOptions = new TransactionOptions
{
    IsolationLevel = System.Transactions.IsolationLevel.ReadCommitted,   // default is Serializable!
    Timeout = TimeSpan.FromSeconds(30)
};

using (var scope = new TransactionScope(
    TransactionScopeOption.Required, txOptions, TransactionScopeAsyncFlowOption.Enabled))
{
    var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1003, ct);
    claim.Status = ClaimStatus.Settled;
    await db.SaveChangesAsync(ct);

    await paymentsRepository.InsertAsync(1003, 30000m, ct);   // Dapper, same connection string

    scope.Complete();      // without this, disposal rolls back
}
```

Caveats:

- **`TransactionScopeAsyncFlowOption.Enabled` is mandatory with `await`.** Without it, the ambient transaction is stored per thread and does not flow across `await`; you get "A TransactionScope must be disposed on the same thread that it was created" or work silently running outside the transaction.
- **Default isolation is `Serializable`**, not `ReadCommitted`. Always pass `TransactionOptions`.
- **Escalation to a distributed transaction.** Opening two connections that are both open at the same time inside one scope (or connections to different servers) promotes the transaction to MSDTC. On .NET (Core), distributed transactions are only supported on Windows from .NET 7, and must be opted into with `TransactionManager.ImplicitDistributedTransactions = true`; otherwise you get an exception. Treat this as something to avoid rather than rely on.
- `TransactionScope` cannot be used with retrying execution strategies (section 7) unless you wrap the whole scope in the strategy yourself.
- Prefer `BeginTransactionAsync` for single-database work; reach for `TransactionScope` when legacy code or several libraries must enlist without passing a transaction around.

## 7. Connection Resiliency and Execution Strategies

Azure SQL and busy servers have transient failures (failovers, throttling). `EnableRetryOnFailure` makes EF retry an operation that failed with a transient error.

```csharp
services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(
    builder.Configuration.GetConnectionString("TechNotesDb"),
    sql => sql.EnableRetryOnFailure(
        maxRetryCount: 5,
        maxRetryDelay: TimeSpan.FromSeconds(10),
        errorNumbersToAdd: null)));
```

Each query and each `SaveChanges` is retried as a unit. But EF cannot retry *your* transaction: if the connection drops after the first of two `SaveChanges`, retrying only the second would be wrong. So with a retrying strategy, this throws:

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);
// InvalidOperationException: The configured execution strategy 'SqlServerRetryingExecutionStrategy'
// does not support user-initiated transactions. Use the execution strategy returned by
// 'DbContext.Database.CreateExecutionStrategy()' to execute all the operations in the transaction as a retriable unit.
```

**Fix: put the whole transaction in a delegate the strategy can re-run.**

```csharp
var strategy = db.Database.CreateExecutionStrategy();

await strategy.ExecuteAsync(async () =>
{
    db.ChangeTracker.Clear();                                  // start each attempt clean

    await using var tx = await db.Database.BeginTransactionAsync(ct);

    var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1003, ct);
    db.ClaimPayments.Add(new ClaimPayment
    {
        ClaimId = 1003, Amount = claim.ApprovedAmount!.Value,
        Reference = "PAY-1003", PaidAtUtc = DateTime.UtcNow
    });
    await db.SaveChangesAsync(ct);

    claim.Status = ClaimStatus.Settled;
    await db.SaveChangesAsync(ct);

    await tx.CommitAsync(ct);
});
```

Rules for the delegate:

- It must be **re-runnable from the start**: load data inside it, and reset the tracker (or create a new context inside it) so a retry does not see entities from the failed attempt.
- No side effects outside the database inside the delegate (emails, HTTP calls), or they repeat on retry.
- **Commit failures are ambiguous**: if the connection drops during `COMMIT`, the transaction may or may not have committed. EF offers `strategy.ExecuteInTransactionAsync(operation, verifySucceeded)` where `verifySucceeded` checks the database (e.g. "does payment PAY-1003 exist?") before retrying. Alternatively make the operation idempotent (a unique `Reference` column).

## 8. Distributed Transactions (Note)

A transaction spanning two databases, or a database plus a message broker, is a distributed transaction. In modern .NET:

- MSDTC-based distributed transactions work only on Windows (.NET 7+, opt-in) and are not available in Azure SQL Database in the classic sense (Azure SQL has its own elastic transactions feature).
- Most cloud architectures avoid them. Use one database per transaction, plus patterns like the **outbox** (write the message to a table in the same transaction, publish it later) and **sagas** (compensating actions) for cross-service consistency.
- Two `DbContext` types pointing at the **same** database can share one transaction: open the connection once, `UseSqlServer(connection)` on both, and `UseTransaction(tx.GetDbTransaction())` on the second.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Every `SaveChanges` runs in its own transaction; one save is atomic without extra code.
- Use `BeginTransactionAsync` when a unit spans several saves, bulk operations, raw SQL or Dapper.
- Disposing an uncommitted transaction rolls it back, but the change tracker is not rolled back.
- EF Core 5+ creates an automatic savepoint around `SaveChanges` inside a user transaction; manual savepoints use `CreateSavepointAsync`/`RollbackToSavepointAsync`.
- Pass an `IsolationLevel` to `BeginTransactionAsync`; `Snapshot` needs `ALLOW_SNAPSHOT_ISOLATION ON`.
- Share with Dapper via `GetDbConnection()` + `GetDbTransaction()`; join an ADO.NET transaction with `UseTransaction`.
- `TransactionScope` needs `TransactionScopeAsyncFlowOption.Enabled` with async code and defaults to `Serializable`.
- With `EnableRetryOnFailure`, wrap user transactions in `CreateExecutionStrategy().ExecuteAsync(...)` and make the delegate re-runnable.
- Avoid distributed transactions; prefer outbox and sagas.

**Cheat sheet**

```csharp
await using var tx = await db.Database.BeginTransactionAsync(ct);
await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Snapshot, ct);
await tx.CommitAsync(ct); await tx.RollbackAsync(ct);
await tx.CreateSavepointAsync("sp", ct); await tx.RollbackToSavepointAsync("sp", ct);
db.Database.CurrentTransaction                      // null if none
db.Database.GetDbConnection()                       // for Dapper
tx.GetDbTransaction()                               // underlying DbTransaction
await db.Database.UseTransactionAsync(sqlTx, ct);   // join external tx
new TransactionScope(TransactionScopeOption.Required, opts, TransactionScopeAsyncFlowOption.Enabled)
sql.EnableRetryOnFailure(5, TimeSpan.FromSeconds(10), null)
await db.Database.CreateExecutionStrategy().ExecuteAsync(async () => { /* tx inside */ });
```

**Checklist**

- [ ] Confirm one `SaveChanges` with an update and an insert runs in a single transaction (enable SQL logging)
- [ ] Settle claim 1003 with a `ClaimPayment` across two saves in an explicit transaction
- [ ] Force a failure in the second save and verify nothing was committed
- [ ] Use a manual savepoint to undo only the payment insert
- [ ] Enable snapshot isolation and run a consistent pending-claims report
- [ ] Insert a payment with Dapper inside an EF transaction using `GetDbTransaction()`
- [ ] Write a `TransactionScope` with `TransactionScopeAsyncFlowOption.Enabled` and `ReadCommitted`
- [ ] Turn on `EnableRetryOnFailure`, see the user-transaction exception, then fix it with an execution strategy

**Interview questions (short answers)**

1. **Is `SaveChanges` transactional?** Yes; each call runs in a transaction and is all-or-nothing.
2. **When do you need an explicit transaction?** When one unit spans several `SaveChanges`, bulk operations, raw SQL or another data access library.
3. **What happens if you dispose a transaction without committing?** It rolls back.
4. **Is the change tracker rolled back with the transaction?** No; discard or clear the context after a failed transaction.
5. **What are automatic savepoints?** Since EF Core 5, `SaveChanges` inside a user transaction sets a savepoint and rolls back to it on failure, keeping the outer transaction usable.
6. **How do you set an isolation level?** `BeginTransactionAsync(IsolationLevel.X)`; `Snapshot` requires `ALLOW_SNAPSHOT_ISOLATION` on the database.
7. **How do you share an EF transaction with Dapper?** Use `Database.GetDbConnection()` and pass `tx.GetDbTransaction()` as Dapper's `transaction` argument.
8. **How does EF join an existing ADO.NET transaction?** Configure the context with the same connection and call `Database.UseTransaction(sqlTransaction)`.
9. **Why `TransactionScopeAsyncFlowOption.Enabled`?** So the ambient transaction flows across `await` continuations.
10. **What is `TransactionScope`'s default isolation level?** `Serializable`.
11. **Why does `BeginTransaction` throw with `EnableRetryOnFailure`?** The retrying strategy cannot retry a user-controlled transaction partially; you must run the whole transaction through `CreateExecutionStrategy().ExecuteAsync`.
12. **What must a retriable delegate guarantee?** It can be re-run from scratch: loads its own data, resets the tracker, has no external side effects.
13. **What is the commit ambiguity problem?** A connection failure during commit leaves the outcome unknown; verify with `ExecuteInTransactionAsync(..., verifySucceeded)` or idempotency.
14. **Are distributed transactions supported in .NET?** Only on Windows from .NET 7 with explicit opt-in; prefer outbox and sagas.
15. **Should you raise isolation to fix lost updates?** Usually no; use optimistic concurrency tokens instead.
