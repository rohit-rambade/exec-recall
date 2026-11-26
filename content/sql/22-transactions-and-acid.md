# Transactions & ACID

A transaction groups several statements into one all-or-nothing unit of work. This page covers the ACID properties, the three transaction modes in SQL Server, `BEGIN`/`COMMIT`/`ROLLBACK`, `@@TRANCOUNT` and nesting, savepoints, `XACT_ABORT`, `TRY...CATCH` with `XACT_STATE()`, what a rollback does not undo, and distributed transactions.

All examples use the `TechNotesDb` tables from the **Sample Database** page. Where a page needs a payments table, it is created inline below.

## 1. What a Transaction Is

A **transaction** is a sequence of statements that SQL Server treats as a single unit: either every change is saved (**commit**) or none of them are (**rollback**).

The classic example in our insurance data is **settling a claim**. Two things must happen together:

1. Mark the claim as `Settled` in `Claims`.
2. Insert a payment row recording the money paid to the hospital.

If step 1 succeeds and step 2 fails, the claim looks settled but nobody was paid. A transaction prevents that half-done state.

**Throwaway table used on this page**

```sql
CREATE TABLE ClaimPayments (
    PaymentId   INT IDENTITY(1,1) PRIMARY KEY,
    ClaimId     INT           NOT NULL REFERENCES Claims(ClaimId),
    PaidAmount  DECIMAL(12,2) NOT NULL CHECK (PaidAmount > 0),
    PaidOn      DATE          NOT NULL DEFAULT (CAST(GETDATE() AS DATE))
);
```

**Settling claim 1003 (Sunita Shah, Approved, 30,000)**

```sql
BEGIN TRANSACTION;

    UPDATE Claims
    SET    Status = 'Settled'
    WHERE  ClaimId = 1003 AND Status = 'Approved';          -- (1 row affected)

    INSERT INTO ClaimPayments (ClaimId, PaidAmount)
    VALUES (1003, 30000);                                   -- (1 row affected)

COMMIT TRANSACTION;                                         -- both changes saved together
```

If anything goes wrong before `COMMIT`, a `ROLLBACK TRANSACTION` undoes both statements.

## 2. ACID Properties

ACID is the set of guarantees a relational database gives for each transaction.

| Property | Meaning | How SQL Server provides it | Claim example |
| --- | --- | --- | --- |
| **Atomicity** | All or nothing | Transaction log records every change; rollback replays it backwards | Claim update and payment insert both happen or neither does |
| **Consistency** | The database moves from one valid state to another | Constraints (PK, FK, CHECK, UNIQUE), triggers, your business rules | A payment can't reference a missing claim (FK); `PaidAmount > 0` (CHECK) |
| **Isolation** | Concurrent transactions don't see each other's half-done work | Locks and row versioning, controlled by isolation levels | Another session doesn't see claim 1003 as Settled before the payment exists |
| **Durability** | Once committed, the change survives a crash or power loss | Write-ahead logging: the log record is hardened to disk before `COMMIT` returns | After `COMMIT`, a server restart still shows the settlement |

**Write-ahead logging (WAL) in one paragraph**

Every change is first written to the **transaction log** (`.ldf`). Data pages in memory are changed and written to the data file (`.mdf`) later, by checkpoints. On restart, SQL Server runs **crash recovery**: it redoes committed transactions whose pages never reached disk and undoes uncommitted ones. That is why committed work is durable and uncommitted work disappears.

**Note:** consistency is partly your job. SQL Server enforces the constraints you declare; it can't enforce rules you only keep in your head (for example "a settled claim must have a payment"). Put such rules in constraints, procedures or triggers.

Isolation is a big topic on its own; see **Isolation Levels, Locking & Deadlocks**.

## 3. Transaction Modes: Autocommit, Explicit, Implicit

SQL Server has three ways a transaction can start.

| Mode | How it starts | How it ends | Default? |
| --- | --- | --- | --- |
| **Autocommit** | Every statement is its own transaction | Commits automatically if the statement succeeds, rolls back if it fails | Yes |
| **Explicit** | You write `BEGIN TRANSACTION` | You write `COMMIT` or `ROLLBACK` | No |
| **Implicit** | `SET IMPLICIT_TRANSACTIONS ON`; the next qualifying statement starts one | You must write `COMMIT` or `ROLLBACK` | No (Oracle-style behaviour) |

### Autocommit

```sql
UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;   -- committed immediately
INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, -5);
-- Msg 547: CHECK constraint violated. Only this INSERT fails;
-- the UPDATE above is already committed. Not atomic as a pair.
```

A single statement is always atomic: an `UPDATE` that touches 1,000 rows either changes all of them or none. But two statements in autocommit mode are two separate transactions.

### Explicit

```sql
BEGIN TRAN;                                  -- TRAN and TRANSACTION are the same keyword
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;
    INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, 30000);
COMMIT;                                      -- COMMIT, COMMIT TRAN, COMMIT WORK all work
```

### Implicit

```sql
SET IMPLICIT_TRANSACTIONS ON;

UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;   -- silently starts a transaction
SELECT @@TRANCOUNT;                                          -- 1
INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, 30000);
COMMIT;                                                      -- required, or locks are held

SET IMPLICIT_TRANSACTIONS OFF;
```

Statements that open an implicit transaction include `SELECT ... FROM table`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE TABLE`, `CREATE`, `ALTER`, `DROP`, `OPEN`, `FETCH`, `GRANT`, `REVOKE`.

**Gotcha:** some client libraries and older JDBC/ODBC settings turn implicit transactions on. A forgotten `COMMIT` then leaves locks held until the connection closes, which shows up as mysterious blocking.

## 4. BEGIN, COMMIT and ROLLBACK

```sql
BEGIN TRAN SettleClaim;                      -- optional name (max 32 chars)

    UPDATE Claims
    SET    Status = 'Settled'
    WHERE  ClaimId = 1003;

    IF @@ROWCOUNT = 0                        -- nothing updated? undo and stop
    BEGIN
        ROLLBACK TRAN SettleClaim;
        RETURN;
    END;

    INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, 30000);

COMMIT TRAN SettleClaim;
```

**Rules**

- `BEGIN TRAN` starts a transaction and increments `@@TRANCOUNT` by 1.
- `COMMIT` decrements `@@TRANCOUNT` by 1. Work is only saved when it reaches **0**.
- `ROLLBACK` (without a savepoint name) undoes **everything** back to the outermost `BEGIN TRAN` and sets `@@TRANCOUNT` to **0**.
- `COMMIT` or `ROLLBACK` with no open transaction raises error 3902 / 3903 ("The COMMIT/ROLLBACK TRANSACTION request has no corresponding BEGIN TRANSACTION").
- Transaction names are only labels for readability; SQL Server only checks the outermost name on `ROLLBACK`.

**Seeing the rollback**

```sql
BEGIN TRAN;
    UPDATE Claims SET ApprovedAmount = 0, Status = 'Rejected' WHERE ClaimId = 1002;
    SELECT Status FROM Claims WHERE ClaimId = 1002;   -- Rejected (inside the transaction)
ROLLBACK;
SELECT Status, ApprovedAmount FROM Claims WHERE ClaimId = 1002;   -- Pending, NULL (back to seed)
```

## 5. @@TRANCOUNT and Nested Transactions

SQL Server does **not** have true nested transactions. A `BEGIN TRAN` inside another only bumps a counter.

```sql
SELECT @@TRANCOUNT;              -- 0

BEGIN TRAN Outer1;
SELECT @@TRANCOUNT;              -- 1
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;

    BEGIN TRAN Inner1;
    SELECT @@TRANCOUNT;          -- 2
        INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, 30000);
    COMMIT TRAN Inner1;          -- does NOT save anything, just 2 -> 1
    SELECT @@TRANCOUNT;          -- 1

ROLLBACK TRAN;                   -- undoes the UPDATE *and* the "committed" INSERT
SELECT @@TRANCOUNT;              -- 0
SELECT Status FROM Claims WHERE ClaimId = 1003;          -- Approved
SELECT COUNT(*) FROM ClaimPayments WHERE ClaimId = 1003; -- 0 (assuming the table was empty)
```

| Statement | Effect on `@@TRANCOUNT` | Saves work? |
| --- | --- | --- |
| `BEGIN TRAN` | +1 | - |
| Inner `COMMIT` (count > 1) | -1 | No |
| Outer `COMMIT` (count = 1) | 1 -> 0 | Yes, everything |
| `ROLLBACK` | -> 0 | Undoes everything |
| `ROLLBACK TRAN savepoint` | unchanged | Undoes back to savepoint |

**Why this matters: procedures that call procedures**

If procedure A starts a transaction and calls procedure B, which also does `BEGIN TRAN ... ROLLBACK`, B's rollback kills A's transaction too. When B returns, SQL Server raises:

```text
Msg 266: Transaction count after EXECUTE indicates a mismatching number of
BEGIN and COMMIT statements. Previous count = 1, current count = 0.
```

**Common pattern: only start a transaction if the caller didn't**

```sql
CREATE OR ALTER PROCEDURE dbo.usp_SettleClaim
    @ClaimId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @OwnTran BIT = 0;
    IF @@TRANCOUNT = 0
    BEGIN
        BEGIN TRAN;
        SET @OwnTran = 1;
    END;

    UPDATE Claims SET Status = 'Settled'
    WHERE  ClaimId = @ClaimId AND Status = 'Approved';

    INSERT INTO ClaimPayments (ClaimId, PaidAmount)
    SELECT ClaimId, ApprovedAmount FROM Claims WHERE ClaimId = @ClaimId;

    IF @OwnTran = 1 COMMIT;      -- the caller commits its own transaction
END;
```

## 6. SAVE TRANSACTION (Savepoints)

A **savepoint** marks a point inside a transaction you can roll back to without abandoning the whole transaction.

```sql
BEGIN TRAN;

    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;          -- keep this

    SAVE TRAN BeforeBonus;                                              -- savepoint

        UPDATE Employees SET Salary = Salary + 5000 WHERE DeptId = 4;   -- Kabir, Meera
        -- business check fails: undo just the bonus

    ROLLBACK TRAN BeforeBonus;                                          -- @@TRANCOUNT still 1

    INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, 30000);

COMMIT;
-- Result: claim 1003 Settled + payment inserted; Kabir 55000 and Meera 48000 unchanged
```

**Points**

- `ROLLBACK TRAN savepointName` does not change `@@TRANCOUNT`; you still must `COMMIT` or `ROLLBACK`.
- Locks taken after the savepoint are **not** released by rolling back to it; they are kept until the transaction ends.
- Savepoints can't be used if the transaction is uncommittable (`XACT_STATE() = -1`), and are not allowed in distributed transactions.
- Use them for "try this optional step, undo it if it fails" logic, or in a called procedure that wants to undo only its own work.

**Procedure-level savepoint pattern**

```sql
-- Inside a nested procedure: undo only my own work on error, if possible
DECLARE @tc INT = @@TRANCOUNT;
IF @tc = 0 BEGIN TRAN; ELSE SAVE TRAN MyProc;
BEGIN TRY
    -- work
    IF @tc = 0 COMMIT;
END TRY
BEGIN CATCH
    IF XACT_STATE() = -1 ROLLBACK;                       -- doomed: must roll back all
    ELSE IF XACT_STATE() = 1 AND @tc = 0 ROLLBACK;       -- my own transaction
    ELSE IF XACT_STATE() = 1 ROLLBACK TRAN MyProc;       -- caller's transaction: undo mine only
    THROW;
END CATCH;
```

## 7. SET XACT_ABORT ON

By default (`XACT_ABORT OFF`), many run-time errors only abort the **failing statement**. The transaction stays open and the next statement keeps running. That surprises most developers.

**Default behaviour (XACT_ABORT OFF)**

```sql
SET XACT_ABORT OFF;
BEGIN TRAN;
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;              -- OK
    INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, -30000);  -- Msg 547, CHECK fails
COMMIT;                                                                     -- still runs!
-- Result: claim 1003 is Settled but there is NO payment. Atomicity lost.
```

**With XACT_ABORT ON**

```sql
SET XACT_ABORT ON;
BEGIN TRAN;
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;
    INSERT INTO ClaimPayments (ClaimId, PaidAmount) VALUES (1003, -30000);  -- Msg 547
COMMIT;                                                                     -- never reached
-- The error rolls back the whole transaction and aborts the batch.
-- Claim 1003 is still Approved.
```

| Setting | Constraint / conversion / most run-time errors | Batch continues? |
| --- | --- | --- |
| `XACT_ABORT OFF` (default) | Only the failing statement is rolled back | Yes |
| `XACT_ABORT ON` | Whole transaction rolled back | No, batch aborted |

**Recommendations**

- Put `SET XACT_ABORT ON;` at the top of every procedure that modifies data inside a transaction.
- It also matters for **client timeouts**: when a .NET command times out, the client sends an "attention" signal that stops the batch but does **not** roll back the open transaction. With `XACT_ABORT ON`, the transaction is rolled back; without it, locks can stay held on a pooled connection.
- It is required for most distributed transaction statements over linked servers.
- Errors raised by `RAISERROR` are **not** affected by `XACT_ABORT`; `THROW` is (it aborts the transaction when `XACT_ABORT` is ON).

## 8. Transactions with TRY...CATCH and XACT_STATE()

The standard, safe template combines `XACT_ABORT ON`, `TRY...CATCH` and a check before rolling back.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_SettleClaimSafe
    @ClaimId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    BEGIN TRY
        BEGIN TRAN;

            DECLARE @Amount DECIMAL(12,2);

            UPDATE Claims
            SET    Status  = 'Settled',
                   @Amount = ApprovedAmount
            WHERE  ClaimId = @ClaimId AND Status = 'Approved';

            IF @@ROWCOUNT = 0
                THROW 50001, 'Claim not found or not in Approved status.', 1;

            INSERT INTO ClaimPayments (ClaimId, PaidAmount)
            VALUES (@ClaimId, @Amount);

        COMMIT;
    END TRY
    BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK;      -- or: IF @@TRANCOUNT > 0 ROLLBACK;
        THROW;                              -- rethrow the original error to the caller
    END CATCH;
END;
GO

EXEC dbo.usp_SettleClaimSafe @ClaimId = 1003;   -- OK: claim Settled, payment 30000 inserted
EXEC dbo.usp_SettleClaimSafe @ClaimId = 1002;   -- Msg 50001: 1002 is Pending, nothing changed
```

**XACT_STATE() values**

| Value | Meaning | What you can do |
| --- | --- | --- |
| `1` | Active, **committable** transaction | `COMMIT` or `ROLLBACK` |
| `0` | No transaction | Nothing to do (`ROLLBACK` would error) |
| `-1` | Active but **uncommittable** ("doomed") | Only `ROLLBACK`; any write or `COMMIT` raises error 3930 |

**`@@TRANCOUNT` vs `XACT_STATE()`**

- `@@TRANCOUNT` tells you **how many** `BEGIN TRAN`s are open, not whether you can commit.
- `XACT_STATE()` tells you **whether** the transaction can be committed.
- With `XACT_ABORT ON`, an error inside `TRY` always makes the transaction doomed (-1), so in `CATCH` the only correct action is `ROLLBACK`.

More on `THROW`, `ERROR_MESSAGE()` and logging is on the **Error Handling** page.

## 9. What Is and Isn't Rolled Back

| Item | Undone by `ROLLBACK`? |
| --- | --- |
| Rows in normal tables | Yes |
| Rows in **temp tables** (`#t`, `##t`) | Yes |
| Rows in **table variables** (`@t`) | **No** |
| Variable assignments (`@x = ...`) | **No** |
| **IDENTITY** values consumed | **No** (gaps appear) |
| **SEQUENCE** values consumed (`NEXT VALUE FOR`) | **No** |
| DDL (`CREATE TABLE`, `ALTER TABLE`) inside the transaction | Yes (SQL Server DDL is transactional) |
| `TRUNCATE TABLE` inside the transaction | Yes |
| Messages already sent (`PRINT`), emails (Database Mail), files written by external code | No |

**Table variables survive a rollback**

```sql
DECLARE @Audit TABLE (Msg VARCHAR(100));
CREATE TABLE #Work (Msg VARCHAR(100));

BEGIN TRAN;
    INSERT INTO @Audit VALUES ('Tried to settle 1003');
    INSERT INTO #Work  VALUES ('Tried to settle 1003');
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;
ROLLBACK;

SELECT COUNT(*) FROM @Audit;    -- 1  (kept)
SELECT COUNT(*) FROM #Work;     -- 0  (rolled back)
SELECT Status FROM Claims WHERE ClaimId = 1003;   -- Approved
```

This makes table variables useful for **capturing error details inside a transaction** and writing them to a log table after the rollback.

**Identity values are not given back**

```sql
CREATE TABLE #IdDemo (Id INT IDENTITY(1,1), Note VARCHAR(20));

INSERT INTO #IdDemo (Note) VALUES ('first');           -- Id 1

BEGIN TRAN;
    INSERT INTO #IdDemo (Note) VALUES ('rolled back'); -- Id 2 consumed
ROLLBACK;

INSERT INTO #IdDemo (Note) VALUES ('third');           -- Id 3, not 2
SELECT Id, Note FROM #IdDemo;
-- Id  Note
-- 1   first
-- 3   third
```

So never rely on identity columns being gap-free (invoice numbers that must be continuous need a different design).

## 10. Keep Transactions Short

While a transaction is open it holds locks (or version-store rows), and other sessions wait. Long transactions cause blocking, deadlocks, and a transaction log that can't be truncated.

**Do**

- Do all reads, validation and calculations **before** `BEGIN TRAN` where it's safe.
- Touch only the rows you need, through indexes, so fewer locks are taken.
- Access tables in the **same order** in every procedure (reduces deadlocks).
- Commit as soon as the unit of work is complete.

**Don't**

- Wait for user input inside a transaction ("are you sure?" dialogs).
- Call web services, send emails or do file I/O inside a transaction.
- Loop over thousands of rows one at a time in one big transaction; batch instead.

**Batching a large update**

```sql
-- Archive old claims in chunks of 5,000 so each transaction stays short
WHILE 1 = 1
BEGIN
    BEGIN TRAN;
        DELETE TOP (5000) FROM Claims
        OUTPUT deleted.* INTO ClaimsArchive        -- assumes an archive table with the same columns
        WHERE ClaimDate < '2024-01-01';
        DECLARE @n INT = @@ROWCOUNT;
    COMMIT;
    IF @n < 5000 BREAK;
END;
```

**Finding long-running open transactions**

```sql
DBCC OPENTRAN;                                    -- oldest active transaction in the current DB

SELECT s.session_id, s.login_name, t.transaction_begin_time,
       DATEDIFF(SECOND, t.transaction_begin_time, SYSDATETIME()) AS open_seconds
FROM   sys.dm_tran_active_transactions t
JOIN   sys.dm_tran_session_transactions st ON st.transaction_id = t.transaction_id
JOIN   sys.dm_exec_sessions s              ON s.session_id     = st.session_id
ORDER BY t.transaction_begin_time;
```

## 11. Distributed Transactions (Briefly)

A **distributed transaction** spans more than one resource manager: two SQL Server instances, SQL Server plus a message queue, and so on. It uses **two-phase commit (2PC)**, coordinated by **MSDTC** (Microsoft Distributed Transaction Coordinator).

1. **Prepare phase:** the coordinator asks each participant "can you commit?". Each writes its changes durably and votes yes or no.
2. **Commit phase:** if all voted yes, everyone commits; otherwise everyone rolls back.

```sql
SET XACT_ABORT ON;
BEGIN DISTRIBUTED TRANSACTION;
    UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;
    INSERT INTO [PaymentsServer].PaymentsDb.dbo.Payments (ClaimId, Amount)  -- linked server
    VALUES (1003, 30000);
COMMIT;
```

**From .NET**, `System.Transactions.TransactionScope` escalates to a distributed transaction when a second connection/resource joins. Distributed transactions are supported in .NET 7+ on **Windows only**.

```csharp
using var scope = new TransactionScope(TransactionScopeAsyncFlowOption.Enabled);
// open connection 1, do work; open connection 2 (different server), do work
scope.Complete();      // commit both, or both roll back on Dispose without Complete
```

**Points**

- Slower and more fragile than local transactions (network, MSDTC configuration, firewall ports).
- Not supported for Azure SQL Database with MSDTC; Azure SQL Managed Instance and elastic database transactions have their own options.
- In modern microservice designs, prefer local transactions plus patterns like the **outbox** or **saga** instead of 2PC.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A transaction is all-or-nothing; ACID = Atomicity, Consistency, Isolation, Durability.
- SQL Server defaults to **autocommit**: each statement is its own transaction.
- `BEGIN TRAN` increments `@@TRANCOUNT`; inner `COMMIT`s only decrement it; work is saved when the count reaches 0.
- `ROLLBACK` without a savepoint undoes everything and sets `@@TRANCOUNT` to 0.
- There are no real nested transactions; savepoints (`SAVE TRAN`) give partial rollback.
- Without `XACT_ABORT ON`, many errors fail only one statement and the transaction continues.
- In `CATCH`, check `XACT_STATE()` (or `@@TRANCOUNT`) before `ROLLBACK`, then `THROW;`.
- Table variables, variables, identity and sequence values are not rolled back.
- Durability comes from write-ahead logging to the transaction log.
- Keep transactions short; never wait for users or external systems inside one.

**Cheat sheet**

```sql
-- Modes
SET IMPLICIT_TRANSACTIONS ON | OFF;

-- Explicit transaction
BEGIN TRAN [name];
COMMIT [TRAN [name]];
ROLLBACK [TRAN [name | savepoint]];
SAVE TRAN savepointName;

-- State
SELECT @@TRANCOUNT;          -- open BEGIN TRAN count
SELECT XACT_STATE();         -- 1 committable, 0 none, -1 doomed

-- Safe template
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRAN;
        -- work
    COMMIT;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK;
    THROW;
END CATCH;

-- Diagnostics
DBCC OPENTRAN;
SELECT * FROM sys.dm_tran_active_transactions;

-- Distributed
BEGIN DISTRIBUTED TRANSACTION;
```

**Checklist**

- [ ] Explain each ACID property with the claim-settlement example
- [ ] Describe autocommit, explicit and implicit transaction modes
- [ ] Predict `@@TRANCOUNT` through nested `BEGIN`/`COMMIT`/`ROLLBACK`
- [ ] Use `SAVE TRAN` to roll back part of a transaction
- [ ] Show what changes when `XACT_ABORT` is ON vs OFF
- [ ] Write the `TRY...CATCH` + `XACT_STATE()` + `THROW` template from memory
- [ ] Prove that table variables and identity values survive a rollback
- [ ] List ways to keep transactions short and find long-open ones
- [ ] Explain two-phase commit and when MSDTC is needed

**Interview questions (short answers)**

1. **What is a transaction?** A unit of work of one or more statements that either all commit or all roll back.
2. **What does ACID stand for?** Atomicity, Consistency, Isolation, Durability.
3. **How does SQL Server guarantee durability?** Write-ahead logging: log records are hardened to disk before `COMMIT` returns; crash recovery redoes/undoes from the log.
4. **What is the default transaction mode?** Autocommit: each statement commits on its own.
5. **What are implicit transactions?** With `IMPLICIT_TRANSACTIONS ON`, a data statement automatically starts a transaction that you must commit or roll back yourself.
6. **Does SQL Server support nested transactions?** Not really. Inner `BEGIN TRAN` only increments `@@TRANCOUNT`; inner `COMMIT` saves nothing; any `ROLLBACK` undoes everything.
7. **What does `@@TRANCOUNT` return?** The number of open `BEGIN TRAN` statements on the current session.
8. **What is a savepoint?** A named point set with `SAVE TRAN`; `ROLLBACK TRAN name` undoes work after it without ending the transaction.
9. **What does `SET XACT_ABORT ON` do?** Makes most run-time errors roll back the whole transaction and abort the batch, instead of just failing one statement.
10. **What is `XACT_STATE()`?** Returns 1 (committable), 0 (no transaction) or -1 (doomed, can only roll back).
11. **Difference between `@@TRANCOUNT` and `XACT_STATE()`?** `@@TRANCOUNT` counts open transactions; `XACT_STATE()` says whether the current one can be committed.
12. **Are table variables affected by rollback?** No. Temp tables are rolled back; table variables and scalar variables are not.
13. **Are identity values reused after a rollback?** No, the consumed values are lost, leaving gaps.
14. **What causes error 266?** A procedure exits with a different `@@TRANCOUNT` than it started with, usually because an inner `ROLLBACK` ended the caller's transaction.
15. **What is a distributed transaction?** A transaction across multiple resource managers, committed with two-phase commit coordinated by MSDTC.
