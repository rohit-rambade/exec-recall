# Error Handling

How SQL Server reports errors and how to handle them in T-SQL: severity and state, the old `@@ERROR` style, `TRY...CATCH` and the `ERROR_*()` functions, `THROW` vs `RAISERROR`, custom messages, what `TRY...CATCH` can't catch, an error-logging pattern, transactions with `XACT_STATE()`, and retrying deadlocks.

All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. Anatomy of a SQL Server Error

Every error has the same parts:

```text
Msg 547, Level 16, State 0, Line 1
The UPDATE statement conflicted with the CHECK constraint "CK__Employees__Salar__3B75D760".
The conflict occurred in database "TechNotesDb", table "dbo.Employees", column 'Salary'.
```

| Part | Example | Meaning |
| --- | --- | --- |
| **Number** (`Msg`) | 547 | Identifies the error; system messages live in `sys.messages` |
| **Severity** (`Level`) | 16 | How serious (0-25) |
| **State** | 0 | Extra code (0-255) to tell apart places that raise the same error |
| **Line** | 1 | Line number in the batch or procedure |
| **Procedure** | `usp_SettleClaim` | Shown when the error happened inside a module |
| **Message** | "The UPDATE statement conflicted..." | Text, with placeholders filled in |

That error comes from:

```sql
UPDATE Employees SET Salary = 0 WHERE EmpId = 2;   -- CHECK (Salary > 0) fails
```

(The constraint name has a random suffix because the sample script didn't name it.)

### Severity levels

| Severity | Meaning | Caught by `TRY...CATCH`? | Connection |
| --- | --- | --- | --- |
| 0-10 | Informational messages / warnings | No (they're just messages) | Stays open |
| 11-16 | **User-correctable errors**: constraint violations, bad syntax, conversion, divide by zero, deadlock (13), custom errors (16) | Yes | Stays open |
| 17-19 | Resource or software problems (out of memory, lock limit, internal limits) | Yes | Stays open; tell the DBA |
| 20-25 | **Fatal** errors (hardware, corruption) | No, when they end the session | Usually **closed** |

Raising severity 19+ yourself requires `sysadmin` and `WITH LOG`.

### Common error numbers

| Number | Error | Seed-data way to cause it |
| --- | --- | --- |
| 208 | Invalid object name | `SELECT * FROM Claim;` (missing "s") |
| 245 | Conversion failed (varchar to int) | `SELECT CAST('abc' AS INT);` |
| 515 | Cannot insert NULL | Insert an employee with no `Name` |
| 547 | Constraint conflict (FK/CHECK) | Claim with `Status = 'Closed'`, or `PolicyId = 99` |
| 2627 | Primary key / unique **constraint** violation | Insert `EmpId = 1` again |
| 2601 | Duplicate key in unique **index** | Duplicate value in a unique index |
| 8134 | Divide by zero | `SELECT Amount / ApprovedAmount FROM Claims` (claim 1004 has 0) |
| 1205 | Deadlock victim | Two sessions updating in opposite order |
| 1222 | Lock request timeout | `SET LOCK_TIMEOUT` exceeded |
| 3960 | Snapshot update conflict | Two SNAPSHOT transactions update the same row |
| 50000+ | User-defined | `THROW 50001, '...', 1;` |

## 2. The Old Way: @@ERROR

Before SQL Server 2005 the only option was `@@ERROR`, which returns the error number of the **last statement** (0 if it succeeded). It is reset by **every** statement, including `IF` and `PRINT`, so you must capture it immediately.

```sql
DECLARE @err INT, @rows INT;

BEGIN TRAN;

UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1003;
SELECT @err = @@ERROR, @rows = @@ROWCOUNT;      -- capture both in ONE statement

IF @err <> 0 OR @rows = 0
BEGIN
    ROLLBACK;
    RETURN;
END;

UPDATE Claims SET Status = 'Closed' WHERE ClaimId = 1003;   -- Msg 547: 'Closed' fails CHECK
IF @@ERROR <> 0                                             -- 547
BEGIN
    ROLLBACK;
    PRINT 'Rolled back';
    RETURN;
END;

COMMIT;
```

**Problems with `@@ERROR`**

- You need a check after every statement; easy to forget one.
- `IF @@ERROR <> 0 PRINT @@ERROR` prints 0: the `IF` itself reset it.
- Batch-aborting errors skip your checks entirely.

You'll still see this in legacy procedures. In new code use `TRY...CATCH`.

## 3. TRY...CATCH

Available since SQL Server 2005. If any statement in the `TRY` block raises an error with severity 11-19, control jumps to the `CATCH` block. If no error happens, the `CATCH` block is skipped.

```sql
BEGIN TRY
    SELECT ClaimId, Amount / ApprovedAmount AS Ratio
    FROM   Claims
    WHERE  ClaimId IN (1003, 1004);           -- 1003 ok (1.0), 1004 has ApprovedAmount 0
    PRINT 'Not reached';
END TRY
BEGIN CATCH
    SELECT ERROR_NUMBER()    AS Num,          -- 8134
           ERROR_SEVERITY()  AS Sev,          -- 16
           ERROR_STATE()     AS St,           -- 1
           ERROR_LINE()      AS Line,         -- 2
           ERROR_PROCEDURE() AS Proc,         -- NULL (ad hoc batch)
           ERROR_MESSAGE()   AS Msg;          -- Divide by zero error encountered.
END CATCH;
```

**Rules**

- `BEGIN TRY ... END TRY` must be **immediately** followed by `BEGIN CATCH ... END CATCH`.
- A TRY/CATCH can't span batches (no `GO` inside) and can't span blocks (`IF` must wrap the whole construct).
- TRY/CATCH blocks can be **nested**; an error inside a `CATCH` goes to the outer `CATCH`.
- An error in a called procedure, trigger or dynamic SQL is caught by the caller's `CATCH`.
- **Not allowed inside user-defined functions** (no `TRY...CATCH`, no `THROW`, no `RAISERROR`).
- After the `CATCH` block finishes, execution continues with the statement after `END CATCH`; the error is **swallowed** unless you rethrow it.
- The client sees no error if you swallow it. Always rethrow or log deliberately.

**Fixing the divide-by-zero properly**

```sql
SELECT ClaimId, Amount / NULLIF(ApprovedAmount, 0) AS Ratio
FROM   Claims;
-- 1001 1.125  | 1002 NULL | 1003 1.000 | 1004 NULL | 1005 1.0869... | 1006 1.000 | 1007 NULL
```

Prevent predictable errors with code (`NULLIF`, `TRY_CAST`, `IF EXISTS` checks); use `TRY...CATCH` for the unpredictable ones.

## 4. The ERROR_*() Functions

| Function | Returns | Outside `CATCH` |
| --- | --- | --- |
| `ERROR_NUMBER()` | Error number | NULL |
| `ERROR_MESSAGE()` | Full message text with placeholders filled | NULL |
| `ERROR_SEVERITY()` | Severity | NULL |
| `ERROR_STATE()` | State | NULL |
| `ERROR_LINE()` | Line number inside the batch/procedure where the error occurred | NULL |
| `ERROR_PROCEDURE()` | Name of the procedure or trigger, or NULL for ad hoc SQL | NULL |

**Points**

- They work anywhere in the scope of the `CATCH` block, including in a procedure **called from** the `CATCH` block. That is what makes a reusable `usp_LogError` possible.
- In nested `CATCH` blocks they return the error of the **innermost** `CATCH` currently running.
- Unlike `@@ERROR`, they don't reset after each statement inside `CATCH`.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_PrintError
AS
    PRINT CONCAT('Error ', ERROR_NUMBER(), ' (sev ', ERROR_SEVERITY(), ') at line ',
                 ERROR_LINE(), ' in ', ISNULL(ERROR_PROCEDURE(), 'batch'), ': ', ERROR_MESSAGE());
GO

BEGIN TRY
    INSERT INTO Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate)
    VALUES (1, 'Duplicate', 1, NULL, 50000, '2025-01-01');   -- EmpId 1 = Anita already
END TRY
BEGIN CATCH
    EXEC dbo.usp_PrintError;
    -- Error 2627 (sev 14) at line 2 in batch: Violation of PRIMARY KEY constraint 'PK__Employee__...'.
    -- Cannot insert duplicate key in object 'dbo.Employees'. The duplicate key value is (1).
END CATCH;
```

## 5. Raising Errors: THROW vs RAISERROR

### THROW (SQL Server 2012+)

```sql
-- THROW error_number (>= 50000), message, state (0-255)
IF NOT EXISTS (SELECT 1 FROM Claims WHERE ClaimId = 2000)
    THROW 50001, 'Claim 2000 does not exist.', 1;
-- Msg 50001, Level 16, State 1, Line 2
-- Claim 2000 does not exist.
```

- Severity is always **16**.
- The statement before `THROW` must end with a **semicolon** (otherwise `THROW` is parsed as an alias).
- No `printf`-style placeholders; build the message first with `CONCAT` or `FORMATMESSAGE` (ad hoc format strings in `FORMATMESSAGE` need SQL Server 2016+).

```sql
DECLARE @ClaimId INT = 1002, @Status VARCHAR(10);
SELECT @Status = Status FROM Claims WHERE ClaimId = @ClaimId;     -- Pending

IF @Status <> 'Approved'
BEGIN
    DECLARE @msg NVARCHAR(2048) =
        FORMATMESSAGE(N'Claim %d is %s; only Approved claims can be settled.', @ClaimId, @Status);
    THROW 50002, @msg, 1;
    -- Msg 50002: Claim 1002 is Pending; only Approved claims can be settled.
END;
```

### RAISERROR (older, still supported)

```sql
-- RAISERROR (message | msg_id, severity, state [, args...]) [WITH LOG | NOWAIT | SETERROR]
RAISERROR (N'Claim %d is %s.', 16, 1, 1002, 'Pending');
-- Msg 50000, Level 16, State 1: Claim 1002 is Pending.

-- Severity 0-10 = message only: great for progress output in long scripts
RAISERROR (N'Processed batch %d', 0, 1, 5) WITH NOWAIT;   -- shows immediately, unlike PRINT
```

Note the spelling: one **E** in the middle (`RAISERROR`), a classic typo trap.

### THROW vs RAISERROR

| | `THROW` | `RAISERROR` |
| --- | --- | --- |
| Introduced | SQL Server 2012 | Old (still supported) |
| Error number | Any number >= 50000, **no need** to exist in `sys.messages` | Ad hoc text uses 50000; a `msg_id` must exist in `sys.messages` |
| Severity | Always 16 | You choose 0-25 |
| Message formatting | None (use `FORMATMESSAGE`/`CONCAT`) | `printf` style: `%s`, `%d` |
| Rethrow original error | `THROW;` rethrows exactly (number, message, severity, state, line) | Can't rethrow; you raise a **new** 50000 error with the old text |
| Effect on the batch (outside TRY) | **Ends the batch** | Execution **continues** with the next statement |
| Honours `XACT_ABORT ON` | Yes (dooms/rolls back the transaction) | No |
| `WITH NOWAIT`, `WITH LOG` | No | Yes |
| Preceding semicolon required | Yes | No |
| Recommended for new code | **Yes** | For progress messages (severity 0-10, `NOWAIT`) and `WITH LOG` |

### Rethrowing with THROW;

Inside a `CATCH` block, `THROW;` with no arguments rethrows the **original** error, including system errors like 547 or 2627. The caller (and your .NET code) sees the real error number.

```sql
BEGIN TRY
    INSERT INTO Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, Status)
    VALUES (1008, 99, 1, '2025-12-15', 10000, 'Pending');      -- PolicyId 99 doesn't exist
END TRY
BEGIN CATCH
    PRINT 'Logging the failure...';
    THROW;      -- Msg 547: The INSERT statement conflicted with the FOREIGN KEY constraint ...
END CATCH;
```

With `RAISERROR(ERROR_MESSAGE(), 16, 1)` instead, the caller would get error **50000**, and code that checks for 547 would break.

## 6. Custom Error Messages (sp_addmessage)

You can store reusable messages in `sys.messages` (server-wide, in `master`). Numbers must be **50001 or higher**.

```sql
EXEC sp_addmessage
     @msgnum   = 50010,
     @severity = 16,
     @msgtext  = N'Claim %d cannot be settled because its status is %s.',
     @lang     = 'us_english';         -- English must exist before other languages

-- Use with RAISERROR directly
RAISERROR (50010, 16, 1, 1002, 'Pending');
-- Msg 50010, Level 16, State 1: Claim 1002 cannot be settled because its status is Pending.

-- Use with THROW through FORMATMESSAGE
DECLARE @m NVARCHAR(2048) = FORMATMESSAGE(50010, 1004, 'Rejected');
THROW 50010, @m, 1;

-- View, change, remove
SELECT message_id, severity, text FROM sys.messages WHERE message_id = 50010;
EXEC sp_addmessage 50010, 16, N'New text %d %s', @replace = 'replace';
EXEC sp_dropmessage 50010;
```

**Points**

- `sys.messages` is per **instance**, not per database. Deploy messages with your database scripts, or the procedures fail on a new server.
- Supports multiple languages for the same number.
- `sp_addmessage` is **not available in Azure SQL Database**. Many teams skip it and just use `THROW` with numbers from a documented range plus a lookup table.

## 7. What TRY...CATCH Cannot Catch

| Not caught | Why / what to do |
| --- | --- |
| **Compile (syntax) errors** in the same batch | The batch never starts running |
| **Name-resolution errors** at the same level (e.g. table doesn't exist, deferred name resolution) | The statement fails to recompile at run time in the same scope. Caught if moved into a procedure or dynamic SQL called from `TRY` |
| Severity 0-10 (warnings, `PRINT`) | Not errors |
| Severity 20+ that ends the connection | The session is gone |
| **Attention events**: client timeout, cancel, `KILL` | The batch is stopped from outside; no `CATCH` runs. Use `SET XACT_ABORT ON` so the transaction is still rolled back |

**Name resolution example**

```sql
BEGIN TRY
    SELECT * FROM ClaimsArchive2019;        -- table doesn't exist
END TRY
BEGIN CATCH
    PRINT 'Caught';                         -- never printed
END CATCH;
-- Msg 208, Level 16: Invalid object name 'ClaimsArchive2019'.

-- Same thing one level down IS caught
BEGIN TRY
    EXEC sp_executesql N'SELECT * FROM ClaimsArchive2019;';
END TRY
BEGIN CATCH
    PRINT CONCAT('Caught ', ERROR_NUMBER());   -- Caught 208
END CATCH;
```

**Syntax error example**

```sql
BEGIN TRY
    SELEC * FROM Claims;                    -- typo
END TRY
BEGIN CATCH
    PRINT 'Caught';
END CATCH;
-- Msg 102: Incorrect syntax near ... The whole batch is rejected; nothing runs, not even CATCH.
```

## 8. Error Logging Table Pattern

Log errors to a table so you can investigate later. Log **after** rolling back, otherwise the rollback removes the log row too.

```sql
CREATE TABLE dbo.ErrorLog (
    ErrorLogId     INT IDENTITY(1,1) PRIMARY KEY,
    LoggedAt       DATETIME2(3)   NOT NULL DEFAULT SYSDATETIME(),
    LoginName      SYSNAME        NOT NULL DEFAULT SUSER_SNAME(),
    ErrorNumber    INT            NULL,
    ErrorSeverity  INT            NULL,
    ErrorState     INT            NULL,
    ErrorProcedure NVARCHAR(128)  NULL,
    ErrorLine      INT            NULL,
    ErrorMessage   NVARCHAR(4000) NULL,
    ExtraInfo      NVARCHAR(4000) NULL
);
GO

CREATE OR ALTER PROCEDURE dbo.usp_LogError
    @ExtraInfo NVARCHAR(4000) = NULL
AS
BEGIN
    SET NOCOUNT ON;
    -- Caller must have rolled back a doomed transaction first
    IF XACT_STATE() = -1 RETURN;

    INSERT INTO dbo.ErrorLog (ErrorNumber, ErrorSeverity, ErrorState,
                              ErrorProcedure, ErrorLine, ErrorMessage, ExtraInfo)
    VALUES (ERROR_NUMBER(), ERROR_SEVERITY(), ERROR_STATE(),
            ERROR_PROCEDURE(), ERROR_LINE(), ERROR_MESSAGE(), @ExtraInfo);
END;
GO
```

**Keeping details across a rollback**

A table variable is not affected by `ROLLBACK`, so it can hold diagnostic data collected **inside** the transaction:

```sql
DECLARE @Trace TABLE (Step VARCHAR(50), At DATETIME2 DEFAULT SYSDATETIME());

BEGIN TRY
    BEGIN TRAN;
        INSERT @Trace (Step) VALUES ('Settling claim 1004');
        UPDATE Claims SET Status = 'Settled' WHERE ClaimId = 1004;
        INSERT @Trace (Step) VALUES ('Updating policy');
        UPDATE Policies SET EndDate = StartDate WHERE PolicyId = 2;   -- CK_Policies_Dates fails (547)
    COMMIT;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK;
    DECLARE @steps NVARCHAR(4000) = (SELECT STRING_AGG(Step, ' > ') FROM @Trace);
    EXEC dbo.usp_LogError @ExtraInfo = @steps;     -- 'Settling claim 1004 > Updating policy'
    THROW;
END CATCH;
```

## 9. Error Handling with Transactions

The standard template for any procedure that changes data:

```sql
CREATE OR ALTER PROCEDURE dbo.usp_ApproveClaim
    @ClaimId        INT,
    @ApprovedAmount DECIMAL(12,2)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;                         -- any error dooms and rolls back the transaction

    BEGIN TRY
        -- Validate before starting the transaction
        IF NOT EXISTS (SELECT 1 FROM Claims WHERE ClaimId = @ClaimId AND Status = 'Pending')
            THROW 50020, 'Claim not found or not pending.', 1;

        IF @ApprovedAmount > (SELECT Amount FROM Claims WHERE ClaimId = @ClaimId)
            THROW 50021, 'Approved amount cannot exceed claimed amount.', 1;

        BEGIN TRAN;
            UPDATE Claims
            SET    Status = 'Approved', ApprovedAmount = @ApprovedAmount
            WHERE  ClaimId = @ClaimId;
        COMMIT;
    END TRY
    BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK;         -- 1 or -1: an open transaction exists
        EXEC dbo.usp_LogError @ExtraInfo = N'usp_ApproveClaim';
        THROW;                                 -- let the caller know
    END CATCH;
END;
GO

EXEC dbo.usp_ApproveClaim 1007, 15000;   -- OK: 1007 Approved, 15000
EXEC dbo.usp_ApproveClaim 1002, 150000;  -- Msg 50021 (1002 claimed 120000)
EXEC dbo.usp_ApproveClaim 1003, 10000;   -- Msg 50020 (1003 is Approved, not Pending)
```

**XACT_STATE() in CATCH**

| `XACT_STATE()` | Situation | Action |
| --- | --- | --- |
| 1 | Transaction open and committable | `ROLLBACK` (or `COMMIT` if you deliberately want partial work) |
| 0 | No transaction | Don't roll back (error 3903) |
| -1 | Doomed (uncommittable) | `ROLLBACK` only; no writes allowed until you do (error 3930) |

**Why both `XACT_ABORT ON` and `TRY...CATCH`?** `TRY...CATCH` handles errors you can catch; `XACT_ABORT ON` covers the ones you can't (client timeout/cancel), making sure the transaction is never left open with locks held.

**Return codes:** procedures can also `RETURN` an integer (0 = success by convention). Use them for expected outcomes ("not found"), and errors for failures. Don't use both for the same thing.

## 10. Retry Pattern for Deadlocks

Some errors are **transient**: running the same work again usually succeeds. The main ones are 1205 (deadlock victim), 1222 (lock timeout) and 3960 (snapshot conflict).

```sql
CREATE OR ALTER PROCEDURE dbo.usp_SettleClaimWithRetry
    @ClaimId INT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    DECLARE @Attempt INT = 1, @MaxAttempts INT = 3;

    WHILE @Attempt <= @MaxAttempts
    BEGIN
        BEGIN TRY
            BEGIN TRAN;
                UPDATE Claims SET Status = 'Settled'
                WHERE  ClaimId = @ClaimId AND Status = 'Approved';

                IF @@ROWCOUNT = 0
                    THROW 50030, 'Claim is not Approved.', 1;
            COMMIT;
            RETURN 0;                                   -- success
        END TRY
        BEGIN CATCH
            IF XACT_STATE() <> 0 ROLLBACK;

            IF ERROR_NUMBER() IN (1205, 1222, 3960) AND @Attempt < @MaxAttempts
            BEGIN
                SET @Attempt += 1;
                WAITFOR DELAY '00:00:00.250';           -- back off a little
            END
            ELSE
            BEGIN
                EXEC dbo.usp_LogError @ExtraInfo = N'usp_SettleClaimWithRetry';
                THROW;                                  -- not transient, or out of attempts
            END;
        END CATCH;
    END;
END;
```

**Points**

- Retry the **whole transaction**, never just the failed statement: the victim's work was already rolled back.
- Limit attempts and back off (ideally with some randomness).
- Retrying hides symptoms; still fix the root cause (access order, indexes).
- On the .NET side, `SqlException.Number` gives the error number; EF Core's `EnableRetryOnFailure()` and Polly policies can do the same retry in application code.

```csharp
catch (SqlException ex) when (ex.Number is 1205 or 1222)
{
    // retry the unit of work
}
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Errors have a number, severity, state, line, procedure and message.
- Severity 11-16 = user errors (caught); 0-10 = messages; 20+ = fatal, usually closes the connection.
- `@@ERROR` resets after every statement; capture it immediately (old style).
- `TRY...CATCH` catches severity 11-19 errors that don't close the connection.
- It can't catch compile errors or same-scope name-resolution errors, and attentions (timeouts) skip `CATCH`.
- `ERROR_*()` functions work only in the scope of a `CATCH` block (including procedures called from it).
- Prefer `THROW` in new code; `THROW;` rethrows the original error unchanged.
- `RAISERROR` is still handy for severity 0-10 progress messages `WITH NOWAIT`.
- In `CATCH`: roll back if `XACT_STATE() <> 0`, log, then `THROW;`.
- Use `SET XACT_ABORT ON` in every data-changing procedure.
- Retry transient errors (1205, 1222, 3960) by re-running the whole transaction.

**Cheat sheet**

```sql
-- Old style
UPDATE T SET ...;  SELECT @err = @@ERROR, @rows = @@ROWCOUNT;

-- Standard template
SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRAN;
        -- work
    COMMIT;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK;
    EXEC dbo.usp_LogError;
    THROW;
END CATCH;

-- Error info (inside CATCH)
ERROR_NUMBER(), ERROR_MESSAGE(), ERROR_SEVERITY(), ERROR_STATE(), ERROR_LINE(), ERROR_PROCEDURE()

-- Raise
THROW 50001, N'Message', 1;                                  -- severity 16, ends batch
DECLARE @m NVARCHAR(2048) = FORMATMESSAGE(N'Claim %d is %s', 1002, 'Pending');
RAISERROR (N'Claim %d is %s', 16, 1, 1002, 'Pending');      -- old style
RAISERROR (N'Step %d done', 0, 1, 3) WITH NOWAIT;           -- progress message

-- Custom messages
EXEC sp_addmessage 50010, 16, N'Claim %d: %s', @lang = 'us_english';
EXEC sp_dropmessage 50010;
```

**Checklist**

- [ ] Read an error message and name its number, severity, state and line
- [ ] Explain the severity ranges and which ones TRY...CATCH catches
- [ ] Rewrite an `@@ERROR` procedure using TRY...CATCH
- [ ] Use all six `ERROR_*()` functions in a logging procedure
- [ ] Compare THROW and RAISERROR and rethrow with `THROW;`
- [ ] Add, use and drop a custom message with sp_addmessage
- [ ] Show an error that TRY...CATCH can't catch and how to work around it
- [ ] Write the transaction + XACT_STATE + log + rethrow template from memory
- [ ] Write a retry loop for deadlocks

**Interview questions (short answers)**

1. **What does an error's severity tell you?** How serious it is: 0-10 informational, 11-16 user errors, 17-19 resource/software errors, 20-25 fatal.
2. **What is the error state for?** A number (0-255) the raiser uses to tell apart different places that raise the same error.
3. **Why is `@@ERROR` awkward?** It's reset by every statement, so you must check it right after each one.
4. **Which errors does TRY...CATCH catch?** Severity above 10 that don't close the connection.
5. **What can't TRY...CATCH catch?** Compile/syntax errors, name-resolution errors in the same scope, severity 20+ errors that end the session, and attentions like client timeouts or KILL.
6. **Can you use TRY...CATCH in a function?** No. It isn't allowed in user-defined functions.
7. **THROW vs RAISERROR?** THROW (2012+) uses severity 16, ends the batch, honours XACT_ABORT and can rethrow the original error; RAISERROR supports custom severity, printf formatting, NOWAIT and LOG, but continues the batch.
8. **How do you rethrow an error?** `THROW;` with no arguments inside a CATCH block.
9. **Why must the statement before THROW end with a semicolon?** Otherwise THROW can be parsed as a column alias of the previous statement.
10. **How do you create a reusable custom message?** `sp_addmessage` with a number of 50001 or higher, then use it with RAISERROR or FORMATMESSAGE.
11. **Where should you log errors when a transaction is open?** After rolling back, otherwise the log insert is rolled back too (or isn't allowed if the transaction is doomed).
12. **What does `XACT_STATE() = -1` mean?** The transaction is doomed: you can only roll it back.
13. **Why use `SET XACT_ABORT ON` if you already have TRY...CATCH?** Because client timeouts skip CATCH; XACT_ABORT makes sure the transaction is rolled back anyway.
14. **Which errors are worth retrying?** Transient ones such as 1205 (deadlock), 1222 (lock timeout) and 3960 (snapshot conflict).
15. **What is error 2627 vs 2601?** 2627 is a duplicate key in a PRIMARY KEY or UNIQUE constraint; 2601 is a duplicate in a unique index.
