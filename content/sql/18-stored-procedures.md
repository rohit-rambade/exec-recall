# Stored Procedures

Named, saved T-SQL batches that run on the server: creating and changing them, parameters (input, defaults, OUTPUT), return codes, result sets, transactions with TRY/CATCH, safe dynamic SQL, SQL injection, plan caching and parameter sniffing, procedure options, and how procedures compare with functions.

All examples use the **Sample Database** (TechNotesDb). Some examples change data; rerun the seed script afterwards to get back to the original values.

## 1. Creating, Altering and Dropping Procedures

A stored procedure is a compiled, named set of statements stored in the database. Callers run it by name, with parameters.

```sql
CREATE PROCEDURE dbo.usp_GetPendingClaims
AS
BEGIN
    SET NOCOUNT ON;

    SELECT ClaimId, PolicyId, ClaimDate, Amount
    FROM dbo.Claims
    WHERE Status = 'Pending'
    ORDER BY ClaimDate;
END;
GO

EXEC dbo.usp_GetPendingClaims;
-- ClaimId  PolicyId  ClaimDate   Amount
-- 1002     1         2025-09-02  120000
-- 1007     4         2025-11-05   15000
```

**Changing and removing**

```sql
ALTER PROCEDURE dbo.usp_GetPendingClaims AS ...;          -- must already exist; keeps permissions
CREATE OR ALTER PROCEDURE dbo.usp_GetPendingClaims AS ...; -- SQL Server 2016 SP1+: create or replace
DROP PROCEDURE dbo.usp_GetPendingClaims;
DROP PROCEDURE IF EXISTS dbo.usp_GetPendingClaims;         -- SQL Server 2016+
```

| Statement | If it exists | If it does not exist | Permissions |
| --- | --- | --- | --- |
| `CREATE` | Error | Creates | New |
| `ALTER` | Replaces | Error | Kept |
| `CREATE OR ALTER` | Replaces | Creates | Kept |
| `DROP` + `CREATE` | Recreates | Creates | **Lost** (must re-grant) |

**Rules to remember**

- `CREATE PROCEDURE` must be the **first statement in its batch**: put `GO` before it in scripts.
- `PROC` is accepted as short for `PROCEDURE`.
- Always use the schema name (`dbo.`) when creating and calling.
- Do **not** name procedures `sp_...`: SQL Server checks `master` first. Use `usp_` or a verb-noun name.
- View the definition: `EXEC sp_helptext 'dbo.usp_GetPendingClaims';` or `OBJECT_DEFINITION(OBJECT_ID('dbo.usp_GetPendingClaims'))`.

## 2. Input Parameters, Defaults and Calling Styles

Parameters start with `@` and have a type. Give a default to make a parameter optional.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_GetClaimsByStatus
    @Status    VARCHAR(10),
    @MinAmount DECIMAL(12,2) = 0          -- optional, default 0
AS
BEGIN
    SET NOCOUNT ON;

    SELECT ClaimId, Amount, Status
    FROM dbo.Claims
    WHERE Status = @Status
      AND Amount >= @MinAmount
    ORDER BY ClaimId;
END;
GO
```

**Positional vs named**

```sql
EXEC dbo.usp_GetClaimsByStatus 'Settled';                 -- positional, default used
-- 1001   45000  Settled
-- 1005  250000  Settled
-- 1006   60000  Settled

EXEC dbo.usp_GetClaimsByStatus 'Settled', 50000;          -- positional
-- 1005  250000  Settled
-- 1006   60000  Settled

EXEC dbo.usp_GetClaimsByStatus @MinAmount = 50000, @Status = 'Settled';   -- named, any order
-- same 2 rows

EXEC dbo.usp_GetClaimsByStatus 'Settled', @MinAmount = DEFAULT;  -- explicit DEFAULT keyword
```

| Style | Pros | Cons |
| --- | --- | --- |
| Positional | Short | Breaks silently if parameters are reordered |
| Named | Self-documenting, order-free, can skip optional params | Longer |

Rules: once you use a named parameter, all following ones must be named. A parameter without a default is required (error 201 if missing). Defaults must be constants or `NULL`, not expressions like `GETDATE()`.

**The optional-filter pattern** uses `NULL` defaults:

```sql
CREATE OR ALTER PROCEDURE dbo.usp_FindClaims
    @HospitalId INT         = NULL,
    @Status     VARCHAR(10) = NULL
AS
BEGIN
    SET NOCOUNT ON;

    SELECT ClaimId, HospitalId, Status
    FROM dbo.Claims
    WHERE (@HospitalId IS NULL OR HospitalId = @HospitalId)
      AND (@Status     IS NULL OR Status     = @Status)
    OPTION (RECOMPILE);       -- see section 9: avoids one bad plan for every combination
END;
GO

EXEC dbo.usp_FindClaims @HospitalId = 1;
-- 1001  1  Settled
-- 1004  1  Rejected
-- 1007  1  Pending

EXEC dbo.usp_FindClaims @HospitalId = 2, @Status = 'Pending';
-- 1002  2  Pending
```

## 3. OUTPUT Parameters

An `OUTPUT` parameter passes a value back to the caller. It must be marked `OUTPUT` in **both** the definition and the call; otherwise the caller's variable is not updated (no error).

```sql
CREATE OR ALTER PROCEDURE dbo.usp_GetPolicyClaimTotals
    @PolicyId    INT,
    @ClaimCount  INT           OUTPUT,
    @TotalAmount DECIMAL(12,2) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT @ClaimCount  = COUNT(*),
           @TotalAmount = ISNULL(SUM(Amount), 0)
    FROM dbo.Claims
    WHERE PolicyId = @PolicyId;
END;
GO

DECLARE @Cnt INT, @Total DECIMAL(12,2);

EXEC dbo.usp_GetPolicyClaimTotals
     @PolicyId    = 1,
     @ClaimCount  = @Cnt   OUTPUT,
     @TotalAmount = @Total OUTPUT;

SELECT @Cnt AS ClaimCount, @Total AS TotalAmount;
-- ClaimCount  TotalAmount
-- 2           165000.00
```

For PolicyId 3 you get `2, 310000.00`; for a policy with no claims, `0, 0.00` thanks to `ISNULL`.

- OUTPUT parameters can also take input (they are really in/out).
- Use them for a few scalar values. For sets of rows, return a result set.
- In ADO.NET: `SqlParameter` with `Direction = ParameterDirection.Output`, read after `ExecuteNonQuery`.

## 4. RETURN Codes

`RETURN` exits the procedure immediately and can return an **integer** status code. By convention `0` means success; non-zero means a specific failure. Without an explicit value, `RETURN` (or reaching the end) returns 0.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_CheckClaimApprovable
    @ClaimId INT
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Claims WHERE ClaimId = @ClaimId)
        RETURN 1;                                   -- not found

    IF EXISTS (SELECT 1 FROM dbo.Claims WHERE ClaimId = @ClaimId AND Status <> 'Pending')
        RETURN 2;                                   -- not pending

    RETURN 0;                                       -- OK
END;
GO

DECLARE @rc INT;
EXEC @rc = dbo.usp_CheckClaimApprovable @ClaimId = 1007;  SELECT @rc;  -- 0 (Pending)
EXEC @rc = dbo.usp_CheckClaimApprovable @ClaimId = 1001;  SELECT @rc;  -- 2 (Settled)
EXEC @rc = dbo.usp_CheckClaimApprovable @ClaimId = 9999;  SELECT @rc;  -- 1 (not found)
```

| Mechanism | Type | Count | Use for |
| --- | --- | --- | --- |
| Result set (`SELECT`) | Any rows/columns | Zero or more sets | Data |
| OUTPUT parameter | Any scalar type | Many | A few computed values, new IDs |
| RETURN | `INT` only | One | Status / success code |
| `THROW` / `RAISERROR` | Error | - | Real errors the caller must handle |

Don't use RETURN for data (like a total amount): it is integer-only and meant for status.

## 5. Returning Result Sets and SET NOCOUNT ON

Every `SELECT` that is not assigning to variables sends a result set to the client. A procedure can return several:

```sql
CREATE OR ALTER PROCEDURE dbo.usp_GetPolicyStatement
    @PolicyNo VARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;

    -- Result set 1: header
    SELECT p.PolicyNo, pt.Name AS Patient, p.SumInsured
    FROM dbo.Policies p
    JOIN dbo.Patients pt ON pt.PatientId = p.PatientId
    WHERE p.PolicyNo = @PolicyNo;

    -- Result set 2: claims
    SELECT c.ClaimId, h.Name AS Hospital, c.Amount, c.Status
    FROM dbo.Claims c
    JOIN dbo.Policies  p ON p.PolicyId   = c.PolicyId
    JOIN dbo.Hospitals h ON h.HospitalId = c.HospitalId
    WHERE p.PolicyNo = @PolicyNo
    ORDER BY c.ClaimId;
END;
GO

EXEC dbo.usp_GetPolicyStatement 'POL-1002';
-- Set 1:  POL-1002  Sunita Shah  300000.00
-- Set 2:  1003  Lifeline   30000.00  Approved
--         1004  City Care  85000.00  Rejected
```

In C#, read multiple sets with `SqlDataReader.NextResult()`, or Dapper's `QueryMultiple`.

**Capturing a procedure's result set in a table:**

```sql
CREATE TABLE #Pending (ClaimId INT, PolicyId INT, ClaimDate DATE, Amount DECIMAL(12,2));
INSERT INTO #Pending EXEC dbo.usp_GetPendingClaims;    -- columns must match exactly
SELECT COUNT(*) FROM #Pending;                         -- 2
```

**SET NOCOUNT ON** stops the "(n rows affected)" message being sent after each statement. Put it first in every procedure:

- Less network traffic, especially in procedures with loops or many statements.
- Some client libraries treat those messages as extra results and get confused.
- It does **not** change `@@ROWCOUNT`, which still works.

## 6. Transactions and TRY/CATCH in Procedures

A procedure that changes several rows or tables should be all-or-nothing. The standard template:

```sql
CREATE OR ALTER PROCEDURE dbo.usp_ApproveClaim
    @ClaimId        INT,
    @ApprovedAmount DECIMAL(12,2)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;          -- any runtime error dooms and rolls back the transaction

    BEGIN TRY
        BEGIN TRANSACTION;

        DECLARE @Amount DECIMAL(12,2), @Status VARCHAR(10);

        SELECT @Amount = Amount, @Status = Status
        FROM dbo.Claims WITH (UPDLOCK, HOLDLOCK)     -- lock the row we are about to change
        WHERE ClaimId = @ClaimId;

        IF @Amount IS NULL
            THROW 50001, 'Claim not found.', 1;
        IF @Status <> 'Pending'
            THROW 50002, 'Only pending claims can be approved.', 1;
        IF @ApprovedAmount < 0 OR @ApprovedAmount > @Amount
            THROW 50003, 'Approved amount must be between 0 and the claimed amount.', 1;

        UPDATE dbo.Claims
        SET Status = 'Approved', ApprovedAmount = @ApprovedAmount
        WHERE ClaimId = @ClaimId;

        COMMIT TRANSACTION;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0
            ROLLBACK TRANSACTION;
        THROW;                  -- re-raise the original error to the caller
    END CATCH;
END;
GO

EXEC dbo.usp_ApproveClaim @ClaimId = 1007, @ApprovedAmount = 15000;
SELECT ClaimId, ApprovedAmount, Status FROM dbo.Claims WHERE ClaimId = 1007;
-- 1007  15000.00  Approved

EXEC dbo.usp_ApproveClaim @ClaimId = 1001, @ApprovedAmount = 40000;
-- Msg 50002, Level 16, State 1, Procedure dbo.usp_ApproveClaim
-- Only pending claims can be approved.

EXEC dbo.usp_ApproveClaim @ClaimId = 1002, @ApprovedAmount = 200000;
-- Msg 50003 ... Approved amount must be between 0 and the claimed amount.
```

**Key points**

- `SET XACT_ABORT ON` makes sure errors such as timeouts from the client do not leave an open transaction holding locks.
- Check `@@TRANCOUNT > 0` before `ROLLBACK`; rolling back with no transaction raises another error.
- `THROW;` with no arguments re-throws the caught error with its original number and message. `THROW` needs the previous statement terminated with `;`.
- User error numbers for `THROW` must be 50000 or higher.
- Inside `CATCH` you can log `ERROR_NUMBER()`, `ERROR_MESSAGE()`, `ERROR_LINE()`, `ERROR_PROCEDURE()` before re-throwing.
- `XACT_STATE()` returns 1 (committable), -1 (doomed: must roll back) or 0 (no transaction).

## 7. Dynamic SQL: sp_executesql vs EXEC

Dynamic SQL builds a statement as a string at run time. Use it when the **structure** of the query changes (optional filters, dynamic sort column, table names), not just the values.

**EXEC (string): avoid for user values**

```sql
DECLARE @Status VARCHAR(10) = 'Pending';
DECLARE @sql NVARCHAR(MAX) =
    N'SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = ''' + @Status + N'''';
EXEC (@sql);
-- 1002  120000
-- 1007   15000
-- Works, but the value is pasted into the SQL text: injection risk,
-- and each different value creates a different cached plan.
```

**sp_executesql (parameterized): the right way**

```sql
DECLARE @sql NVARCHAR(MAX) =
    N'SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = @pStatus AND Amount >= @pMin';

EXEC sys.sp_executesql
     @sql,
     N'@pStatus VARCHAR(10), @pMin DECIMAL(12,2)',    -- parameter definitions
     @pStatus = 'Pending',
     @pMin    = 20000;
-- 1002  120000
```

| | `EXEC (@sql)` | `sp_executesql` |
| --- | --- | --- |
| Parameters | No; values concatenated into text | Yes, typed parameters |
| SQL injection | Vulnerable if user input is concatenated | Safe for values |
| Plan reuse | New plan per distinct text | One plan reused for all values |
| OUTPUT parameters | No | Yes |
| Statement type | `VARCHAR` or `NVARCHAR` | Must be `NVARCHAR` |

**A dynamic search procedure** that only includes the filters supplied (good plans, no injection):

```sql
CREATE OR ALTER PROCEDURE dbo.usp_SearchClaims
    @HospitalId INT           = NULL,
    @Status     VARCHAR(10)   = NULL,
    @MinAmount  DECIMAL(12,2) = NULL,
    @SortColumn SYSNAME       = 'ClaimId'
AS
BEGIN
    SET NOCOUNT ON;

    -- Whitelist identifiers: they cannot be parameters
    IF @SortColumn NOT IN ('ClaimId', 'ClaimDate', 'Amount')
        THROW 50010, 'Invalid sort column.', 1;

    DECLARE @sql NVARCHAR(MAX) =
        N'SELECT ClaimId, HospitalId, ClaimDate, Amount, Status
          FROM dbo.Claims
          WHERE 1 = 1';

    IF @HospitalId IS NOT NULL SET @sql += N' AND HospitalId = @pHospitalId';
    IF @Status     IS NOT NULL SET @sql += N' AND Status = @pStatus';
    IF @MinAmount  IS NOT NULL SET @sql += N' AND Amount >= @pMinAmount';

    SET @sql += N' ORDER BY ' + QUOTENAME(@SortColumn) + N';';

    EXEC sys.sp_executesql @sql,
         N'@pHospitalId INT, @pStatus VARCHAR(10), @pMinAmount DECIMAL(12,2)',
         @pHospitalId = @HospitalId, @pStatus = @Status, @pMinAmount = @MinAmount;
END;
GO

EXEC dbo.usp_SearchClaims @HospitalId = 1, @MinAmount = 20000, @SortColumn = 'Amount';
-- ClaimId  HospitalId  ClaimDate   Amount  Status
-- 1001     1           2025-05-10   45000  Settled
-- 1004     1           2025-12-01   85000  Rejected
```

Passing unused parameters to `sp_executesql` is fine; each distinct combination of filters gets its own cached plan.

## 8. SQL Injection and QUOTENAME

SQL injection happens when user input is concatenated into SQL text and changes the statement's meaning.

```sql
-- Vulnerable
DECLARE @Status VARCHAR(100) = 'x'' OR 1 = 1 --';   -- what an attacker types: x' OR 1 = 1 --
DECLARE @sql NVARCHAR(MAX) =
    N'SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = ''' + @Status + N'''';
PRINT @sql;
-- SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = 'x' OR 1 = 1 --'
EXEC (@sql);   -- returns all 7 claims. With '; DROP TABLE ...' it could do far worse.
```

**Defences**

1. **Parameterize values** with `sp_executesql` (or parameters in ADO.NET/EF). Parameters are never parsed as SQL.
2. **Identifiers** (table, column, sort names) cannot be parameters. **Whitelist** them, and wrap them with `QUOTENAME`, which adds brackets and escapes `]`:

```sql
SELECT QUOTENAME('Amount');            -- [Amount]
SELECT QUOTENAME('Amount]; DROP--');   -- [Amount]]; DROP--]   (treated as one odd name, not code)
SELECT QUOTENAME('O''Brien', '''');    -- 'O''Brien'   (quote a string literal)
```

3. **Least privilege:** the application login should have `EXECUTE` on procedures, not `db_owner`. Dynamic SQL runs with the caller's permissions (ownership chaining does not apply), so the caller needs rights on the tables it touches unless the procedure uses `EXECUTE AS` or module signing.
4. Validate types and lengths; `QUOTENAME` returns NULL for inputs over 128 characters.

Static (non-dynamic) procedures with parameters are not vulnerable: `WHERE Status = @Status` treats the value as data.

## 9. Plan Caching and Parameter Sniffing

The first time a procedure runs, SQL Server compiles a plan **using the parameter values of that call** ("sniffing" them) and caches it. Later calls reuse the plan, whatever their values. This is usually good (no compile cost), but bad when values have very different row counts.

Example on a large table: 1% of claims are `Pending`, 90% are `Settled`.

- First call `@Status = 'Pending'` compiles a seek + key lookup plan (great for few rows).
- Next call `@Status = 'Settled'` reuses it and does millions of key lookups: very slow.
- If the procedure is recompiled while someone runs `'Settled'` first, the cached plan becomes a scan, and pending lookups get slower.

Symptom: "the procedure is fast in SSMS but slow from the app" (often different SET options, so different cached plans) or "slow since yesterday, fine after a restart".

**Fixes**

```sql
-- 1. Recompile this statement every time: best plan per value, costs CPU per call
SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = @Status
OPTION (RECOMPILE);

-- 2. Optimize for a typical value
SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = @Status
OPTION (OPTIMIZE FOR (@Status = 'Pending'));

-- 3. Optimize for an average (density-based) estimate, ignore the sniffed value
SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = @Status
OPTION (OPTIMIZE FOR UNKNOWN);

-- 4. Recompile the whole procedure on every call
CREATE OR ALTER PROCEDURE dbo.usp_X @Status VARCHAR(10)
WITH RECOMPILE
AS ...;

-- 5. One-off recompile for a single call, or mark for recompile next time
EXEC dbo.usp_GetClaimsByStatus @Status = 'Settled' WITH RECOMPILE;
EXEC sp_recompile 'dbo.usp_GetClaimsByStatus';
```

| Option | When to use |
| --- | --- |
| `OPTION (RECOMPILE)` on the statement | Infrequent or catch-all queries where a perfect plan matters more than compile time |
| `OPTIMIZE FOR (@p = value)` | One value is the most common or most important |
| `OPTIMIZE FOR UNKNOWN` | You want a stable "average" plan |
| `WITH RECOMPILE` on the procedure | Rarely; recompiles every statement, plan not cached |
| Query Store plan forcing | Pin a known good plan without code changes (2016+) |
| Parameter Sensitive Plan optimization | SQL Server 2022 (compat level 160) can cache several plans per query for different value ranges automatically |

Copying parameters into local variables also disables sniffing (it behaves like `OPTIMIZE FOR UNKNOWN`), but it hides the intent; prefer the explicit hint.

## 10. Procedure Options: RECOMPILE, EXECUTE AS, ENCRYPTION

```sql
CREATE OR ALTER PROCEDURE dbo.usp_ClaimsReport
    @FromDate DATE
WITH RECOMPILE, EXECUTE AS OWNER
AS
BEGIN
    SET NOCOUNT ON;
    SELECT ClaimId, ClaimDate, Amount FROM dbo.Claims WHERE ClaimDate >= @FromDate;
END;
GO
```

| Option | Effect |
| --- | --- |
| `WITH RECOMPILE` | No plan is cached; compiled on every execution |
| `WITH EXECUTE AS CALLER` | Default: runs with the caller's permissions |
| `WITH EXECUTE AS OWNER` / `SELF` / `'user'` | Runs as the procedure owner / its creator / a named user; lets callers do things they lack direct rights for (including dynamic SQL) |
| `WITH ENCRYPTION` | Obfuscates the definition in `sys.sql_modules`; easily reversed, so not real security. Keep source in version control |
| `WITH NATIVE_COMPILATION, SCHEMABINDING` | Natively compiled procedure for memory-optimized tables (In-Memory OLTP) |

**Permissions:** `GRANT EXECUTE ON dbo.usp_ApproveClaim TO AppRole;` Thanks to **ownership chaining**, a caller with only EXECUTE can still read and change tables the procedure uses (same owner, static SQL), so you can deny direct table access entirely.

## 11. Advantages of Stored Procedures, and Procedure vs Function

**Advantages**

- **Security:** grant EXECUTE only; hide tables; parameters prevent injection.
- **Performance:** cached, reused plans; less network traffic (one call instead of many statements).
- **Encapsulation:** business logic in one place, callable from many apps; change it without redeploying clients.
- **Transactions:** multi-statement work wrapped safely on the server.
- **Maintainability:** clear contract (parameters in, results out).

**Disadvantages:** business logic split between app and database, harder unit testing and versioning, vendor lock-in to T-SQL, and parameter-sniffing surprises.

| | Stored procedure | User-defined function |
| --- | --- | --- |
| Called with | `EXEC` | Inside a query: `SELECT`, `WHERE`, `JOIN`, `APPLY` |
| Returns | 0..n result sets, OUTPUT params, INT return code | A scalar value or a table (exactly one) |
| Can modify data (INSERT/UPDATE/DELETE) | Yes | No (except local table variables) |
| Transactions | Yes | No |
| TRY/CATCH | Yes | No |
| Dynamic SQL | Yes | No |
| Temp tables | Yes | No (table variables only) |
| Can call | Procedures and functions | Functions only (and extended procedures) |
| Usable in SELECT / WHERE / JOIN | No | Yes |
| OUTPUT parameters | Yes | No |
| Typical use | Business operations, data changes, reports | Reusable calculations and parameterized views |

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `CREATE OR ALTER` (2016 SP1+) keeps permissions; `DROP` + `CREATE` loses them.
- Start every procedure with `SET NOCOUNT ON`; use `SET XACT_ABORT ON` when it writes data.
- OUTPUT must be specified in the definition and in the call.
- RETURN returns an INT status only; return data with result sets or OUTPUT params.
- Use `BEGIN TRY / BEGIN TRAN / COMMIT / END TRY / BEGIN CATCH / IF @@TRANCOUNT > 0 ROLLBACK / THROW`.
- Dynamic SQL: `sp_executesql` with parameters for values; whitelist + `QUOTENAME` for identifiers. Never concatenate user input.
- Plans are compiled with the first call's parameter values (parameter sniffing); fix with `OPTION (RECOMPILE)`, `OPTIMIZE FOR`, or Query Store.
- Do not prefix procedure names with `sp_`.
- Functions are for reusable expressions inside queries; procedures are for operations.

**Cheat sheet**

```sql
CREATE OR ALTER PROCEDURE dbo.usp_Name
    @In    INT,
    @Opt   VARCHAR(10) = NULL,
    @Out   INT OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;
    BEGIN TRY
        BEGIN TRAN;
        -- work ...
        SET @Out = @@ROWCOUNT;
        COMMIT;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        THROW;
    END CATCH;
    RETURN 0;
END;
GO

DECLARE @o INT, @rc INT;
EXEC @rc = dbo.usp_Name @In = 1, @Out = @o OUTPUT;

EXEC sys.sp_executesql N'SELECT * FROM dbo.Claims WHERE Status = @s',
                       N'@s VARCHAR(10)', @s = 'Pending';

SELECT ... OPTION (RECOMPILE);
SELECT ... OPTION (OPTIMIZE FOR (@Status = 'Pending'));
EXEC sp_recompile 'dbo.usp_Name';
EXEC sp_helptext 'dbo.usp_Name';
DROP PROCEDURE IF EXISTS dbo.usp_Name;
GRANT EXECUTE ON dbo.usp_Name TO AppRole;
```

**Checklist**

- [ ] Create, alter and drop a procedure; explain CREATE OR ALTER vs DROP/CREATE
- [ ] Call a procedure with positional and named parameters and use defaults
- [ ] Return values with OUTPUT parameters and a RETURN code
- [ ] Return multiple result sets and capture one with INSERT ... EXEC
- [ ] Write the TRY/CATCH + transaction template from memory
- [ ] Build a dynamic search with sp_executesql and a whitelisted ORDER BY
- [ ] Demonstrate SQL injection and fix it
- [ ] Explain parameter sniffing and three ways to fix it
- [ ] Compare stored procedures and functions

**Interview questions (short answers)**

1. **What is a stored procedure?** A named, precompiled set of T-SQL statements stored in the database and executed with EXEC.
2. **Why use SET NOCOUNT ON?** It suppresses "rows affected" messages, reducing network traffic and avoiding confusion in some clients.
3. **How do you return a value from a procedure?** Result sets for rows, OUTPUT parameters for scalar values, RETURN for an integer status code.
4. **What happens if you forget OUTPUT in the EXEC call?** The procedure runs but the caller's variable is not updated; no error is raised.
5. **ALTER vs DROP and CREATE?** ALTER keeps permissions and dependencies; DROP + CREATE loses granted permissions.
6. **EXEC vs sp_executesql?** sp_executesql supports typed parameters, prevents injection for values and reuses plans; EXEC runs a concatenated string.
7. **How do you safely use a dynamic column name?** Whitelist the allowed names and wrap with QUOTENAME.
8. **What is parameter sniffing?** SQL Server builds the cached plan using the first execution's parameter values, which may be bad for other values.
9. **How do you fix parameter sniffing?** OPTION (RECOMPILE), OPTIMIZE FOR a value or UNKNOWN, Query Store plan forcing, or (2022) Parameter Sensitive Plan optimization.
10. **Why use SET XACT_ABORT ON?** So any runtime error, including client timeouts, rolls back the whole transaction instead of leaving it open.
11. **Can a function call a stored procedure?** No (apart from extended procedures); a procedure can call functions.
12. **Can you use a stored procedure in a SELECT?** No. Use a function, or capture the results with INSERT ... EXEC into a table.
13. **Why avoid the sp_ prefix?** SQL Server searches master first for sp_ procedures, adding overhead and risking a clash with system procedures.
14. **What is ownership chaining?** When a procedure and the tables it uses share an owner, callers need only EXECUTE permission; table permissions are not checked (for static SQL).
15. **Does WITH ENCRYPTION protect the code?** Only lightly; it obfuscates the text, which can be recovered with known tools.
