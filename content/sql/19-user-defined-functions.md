# User-Defined Functions

Reusable logic you can call inside a query: scalar functions (and scalar UDF inlining in SQL Server 2019+), inline and multi-statement table-valued functions, using TVFs with CROSS APPLY, SCHEMABINDING, determinism, the restrictions on functions, performance, and how functions compare with stored procedures.

All examples use the **Sample Database** (TechNotesDb).

## 1. Built-in vs User-Defined Functions

SQL Server ships with hundreds of **built-in** functions; you write **user-defined functions (UDFs)** for logic of your own.

| Category | Examples |
| --- | --- |
| Built-in scalar | `LEN`, `UPPER`, `ISNULL`, `COALESCE`, `DATEADD`, `DATEDIFF`, `GETDATE`, `CAST`, `ROUND`, `IIF` |
| Built-in aggregate | `SUM`, `COUNT`, `AVG`, `MIN`, `MAX`, `STRING_AGG` |
| Built-in window / ranking | `ROW_NUMBER`, `RANK`, `LAG`, `LEAD` |
| Built-in table-valued | `STRING_SPLIT` (2016+), `OPENJSON` (2016+), `GENERATE_SERIES` (2022+) |
| System / metadata | `OBJECT_ID`, `DB_NAME`, `@@ROWCOUNT`, `SCOPE_IDENTITY()` |

**User-defined function types**

| Type | Returns | Body |
| --- | --- | --- |
| Scalar function | One value (`INT`, `DECIMAL`, `VARCHAR`...) | `BEGIN ... RETURN value; END` |
| Inline table-valued function (iTVF) | A table | A single `RETURN (SELECT ...)` |
| Multi-statement table-valued function (MSTVF) | A declared table variable | `BEGIN ... INSERT @t ...; RETURN; END` |

(CLR functions written in .NET also exist, but are rarely used.)

## 2. Scalar Functions

A scalar function takes parameters and returns a single value. You call it with its **schema name** (`dbo.`), which is required for scalar UDFs.

**Approval percentage of a claim**

```sql
CREATE OR ALTER FUNCTION dbo.fn_ApprovalPercent
(
    @Amount         DECIMAL(12,2),
    @ApprovedAmount DECIMAL(12,2)
)
RETURNS DECIMAL(5,2)
AS
BEGIN
    IF @ApprovedAmount IS NULL OR @Amount = 0
        RETURN NULL;                               -- pending: no decision yet

    RETURN CAST(@ApprovedAmount * 100.0 / @Amount AS DECIMAL(5,2));
END;
GO

SELECT ClaimId, Amount, ApprovedAmount,
       dbo.fn_ApprovalPercent(Amount, ApprovedAmount) AS ApprovalPct
FROM dbo.Claims;
-- ClaimId  Amount  ApprovedAmount  ApprovalPct
-- 1001      45000   40000           88.89
-- 1002     120000    NULL            NULL
-- 1003      30000   30000          100.00
-- 1004      85000       0            0.00
-- 1005     250000  230000           92.00
-- 1006      60000   60000          100.00
-- 1007      15000    NULL            NULL
```

**Age on a given date** (the classic `DATEDIFF(YEAR, ...)` trap: it counts year boundaries crossed, not birthdays)

```sql
SELECT DATEDIFF(YEAR, '1985-03-12', '2025-01-01');   -- 40, but Ravi is still 39 on that date

CREATE OR ALTER FUNCTION dbo.fn_AgeOn (@DOB DATE, @AsOf DATE)
RETURNS INT
AS
BEGIN
    RETURN DATEDIFF(YEAR, @DOB, @AsOf)
         - CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, @DOB, @AsOf), @DOB) > @AsOf
                THEN 1 ELSE 0 END;                   -- birthday not reached yet this year
END;
GO

SELECT dbo.fn_AgeOn('1985-03-12', '2025-01-01');    -- 39

SELECT Name, DOB, dbo.fn_AgeOn(DOB, '2025-12-31') AS Age
FROM dbo.Patients;
-- Ravi Kumar   1985-03-12  40
-- Sunita Shah  1990-07-25  35
-- Arjun Mehta  1978-11-02  47
-- Kavya Nair   2001-01-18  24
-- Imran Khan   1995-05-30  30
```

**Where scalar functions can be used:** `SELECT` list, `WHERE`, `ORDER BY`, `GROUP BY`, `CHECK` and `DEFAULT` constraints, computed columns, and assigned to variables (`SET @x = dbo.fn_...`). They can also be run with `EXEC`, but that is unusual.

**Default parameter values** must be requested with the `DEFAULT` keyword; you cannot just leave them out:

```sql
CREATE OR ALTER FUNCTION dbo.fn_ClaimBand (@Amount DECIMAL(12,2), @Threshold DECIMAL(12,2) = 100000)
RETURNS VARCHAR(5)
AS
BEGIN
    RETURN CASE WHEN @Amount >= @Threshold THEN 'High' ELSE 'Low' END;
END;
GO

SELECT dbo.fn_ClaimBand(120000, DEFAULT);   -- High
SELECT dbo.fn_ClaimBand(45000, DEFAULT);    -- Low
-- SELECT dbo.fn_ClaimBand(45000);          -- ERROR: insufficient number of arguments
```

## 3. Scalar UDF Performance and Inlining (SQL Server 2019+)

Before SQL Server 2019, scalar UDFs are a well-known performance trap:

- They run **once per row**, like a hidden loop (RBAR: row by agonizing row), with call overhead each time.
- A query that calls a T-SQL scalar UDF cannot use a **parallel plan**.
- Their cost is **hidden**: the plan shows a cheap Compute Scalar, and `SET STATISTICS IO` does not report reads done inside the function.
- If the function reads tables, it runs a query per row, like a correlated subquery that the optimizer cannot rewrite into a join.

**Scalar UDF inlining (Froid)**, SQL Server 2019+ at database compatibility level 150 or higher, automatically rewrites many scalar UDFs into relational expressions inside the calling query, so they behave like inline code: set-based, parallel-capable, and properly costed.

```sql
-- Is a function inlineable?
SELECT OBJECT_NAME(object_id) AS FunctionName, is_inlineable
FROM sys.sql_modules
WHERE OBJECT_NAME(object_id) IN ('fn_ApprovalPercent', 'fn_AgeOn');
-- fn_ApprovalPercent  1
-- fn_AgeOn            1

-- Turn inlining off for one function (sys.sql_modules.inline_type shows 0 = off, 1 = on) ...
CREATE OR ALTER FUNCTION dbo.fn_YearsBetween (@From DATE, @To DATE)
RETURNS INT
WITH INLINE = OFF
AS
BEGIN
    RETURN DATEDIFF(YEAR, @From, @To);
END;
GO

-- ... or for the whole database

ALTER DATABASE SCOPED CONFIGURATION SET TSQL_SCALAR_UDF_INLINING = OFF;   -- default is ON

-- Or for one query
SELECT dbo.fn_AgeOn(DOB, '2025-12-31') FROM dbo.Patients
OPTION (USE HINT ('DISABLE_TSQL_SCALAR_UDF_INLINING'));
```

**Things that prevent inlining** (main ones): calling time-dependent or side-effecting built-ins such as `GETDATE()`, using table variables or TVPs, `EXECUTE AS` other than CALLER, CLR or user-defined types, the function being used in a computed column or CHECK constraint, or being called from a `GROUP BY` clause. Microsoft has added further exclusions in cumulative updates, so always check `is_inlineable`.

So prefer passing the date in (`@AsOf`) over calling `GETDATE()` inside the function: it is testable, deterministic and inlineable.

## 4. Inline Table-Valued Functions (iTVF)

An inline TVF is a single `SELECT` with parameters: a **parameterized view**. The optimizer expands it into the calling query exactly like a view, so it gets proper estimates, indexes and parallelism. It is the best-performing kind of UDF.

```sql
CREATE OR ALTER FUNCTION dbo.fn_ClaimsByHospital (@HospitalId INT)
RETURNS TABLE
AS
RETURN
(
    SELECT ClaimId, PolicyId, ClaimDate, Amount, Status
    FROM dbo.Claims
    WHERE HospitalId = @HospitalId
);
GO

SELECT * FROM dbo.fn_ClaimsByHospital(2);
-- ClaimId  PolicyId  ClaimDate   Amount  Status
-- 1002     1         2025-09-02  120000  Pending
-- 1003     2         2025-07-15   30000  Approved

-- Use it like any table: filter, join, aggregate
SELECT Status, SUM(Amount) AS Total
FROM dbo.fn_ClaimsByHospital(1)
GROUP BY Status;
-- Pending   15000
-- Rejected  85000
-- Settled   45000
```

Points:

- No `BEGIN ... END`, no variables, just `RETURN (SELECT ...)`. CTEs are allowed inside.
- `ORDER BY` inside is not allowed unless with `TOP`/`OFFSET`, and even then order the final result in the outer query.
- Simple inline TVFs are **updatable**, like simple views: `UPDATE dbo.fn_ClaimsByHospital(2) SET ...` works, though it is rarely used.
- Parameter defaults also need `DEFAULT` in the call.

## 5. Multi-Statement Table-Valued Functions (MSTVF)

An MSTVF declares a return table variable, fills it with any number of statements (loops, IFs, several inserts), and returns it. Use it only when the logic genuinely cannot be one `SELECT`.

```sql
-- Walk up the manager chain of an employee
CREATE OR ALTER FUNCTION dbo.fn_ManagerChain (@EmpId INT)
RETURNS @Chain TABLE
(
    Lvl   INT          NOT NULL,
    EmpId INT          NOT NULL,
    Name  VARCHAR(50)  NOT NULL
)
AS
BEGIN
    DECLARE @Lvl INT = 0, @Cur INT = @EmpId;

    WHILE @Cur IS NOT NULL AND @Lvl < 100            -- guard against cycles
    BEGIN
        INSERT INTO @Chain (Lvl, EmpId, Name)
        SELECT @Lvl, EmpId, Name FROM dbo.Employees WHERE EmpId = @Cur;

        SET @Cur = (SELECT ManagerId FROM dbo.Employees WHERE EmpId = @Cur);  -- NULL if none
        SET @Lvl += 1;
    END;

    RETURN;                                           -- returns @Chain
END;
GO

SELECT * FROM dbo.fn_ManagerChain(3);
-- Lvl  EmpId  Name
-- 0    3      Amit
-- 1    2      Rohit
-- 2    1      Anita

SELECT * FROM dbo.fn_ManagerChain(9);
-- 0    9      Pooja
-- 1    5      Neha
-- 2    1      Anita
```

(This particular example can also be an inline TVF wrapping a recursive CTE, which would perform better. The loop is shown to illustrate the MSTVF syntax.)

**Why MSTVFs are often slow**

- The result is a **table variable** with no statistics. The optimizer guesses its row count: **1 row** under the legacy cardinality estimator, **100 rows** with the 2014+ estimator.
- **Interleaved execution** (SQL Server 2017+, compatibility level 140+) pauses optimization, runs the MSTVF, and uses the actual row count for the rest of the plan. This improves things but does not make MSTVFs as good as inline TVFs.
- The body runs as a separate unit; the optimizer cannot push filters from the outer query into it.

| | Inline TVF | Multi-statement TVF |
| --- | --- | --- |
| Body | One `SELECT` | Any statements, `BEGIN ... END` |
| Returns | Result of the SELECT | A declared table variable |
| Optimizer sees inside | Yes, expanded like a view | No, treated as a black box |
| Row estimate | Real statistics | Fixed guess (1 or 100), or actual with interleaved execution (2017+) |
| Performance | Best | Often poor for large results |
| Use when | Almost always | Logic truly needs loops or several steps |

## 6. Using TVFs with CROSS APPLY and OUTER APPLY

`APPLY` calls a table-valued function **once per row** of the left table, passing columns from that row. This is something a plain `JOIN` cannot do, because a joined function cannot see columns from the other table.

| Operator | Behaves like | Left rows with no function rows |
| --- | --- | --- |
| `CROSS APPLY` | Inner join | Removed |
| `OUTER APPLY` | Left join | Kept, function columns NULL |

```sql
SELECT h.Name AS Hospital, c.ClaimId, c.Amount
FROM dbo.Hospitals h
CROSS APPLY dbo.fn_ClaimsByHospital(h.HospitalId) c
ORDER BY h.HospitalId, c.ClaimId;
-- City Care    1001   45000
-- City Care    1004   85000
-- City Care    1007   15000
-- Lifeline     1002  120000
-- Lifeline     1003   30000
-- Apollo Plus  1005  250000
-- Apollo Plus  1006   60000
-- (7 rows: Sunrise has no claims and is dropped)

SELECT h.Name AS Hospital, c.ClaimId, c.Amount
FROM dbo.Hospitals h
OUTER APPLY dbo.fn_ClaimsByHospital(h.HospitalId) c
ORDER BY h.HospitalId, c.ClaimId;
-- ... same 7 rows, plus:
-- Sunrise      NULL    NULL
-- (8 rows)
```

**Top-N per group** with an inline TVF:

```sql
CREATE OR ALTER FUNCTION dbo.fn_TopClaimsForPolicy (@PolicyId INT, @N INT)
RETURNS TABLE
AS
RETURN
(
    SELECT TOP (@N) ClaimId, Amount, Status
    FROM dbo.Claims
    WHERE PolicyId = @PolicyId
    ORDER BY Amount DESC
);
GO

SELECT p.PolicyNo, pt.Name, t.ClaimId, t.Amount
FROM dbo.Policies p
JOIN dbo.Patients pt ON pt.PatientId = p.PatientId
CROSS APPLY dbo.fn_TopClaimsForPolicy(p.PolicyId, 1) t
ORDER BY p.PolicyNo;
-- POL-1001  Ravi Kumar   1002  120000
-- POL-1002  Sunita Shah  1004   85000
-- POL-1003  Arjun Mehta  1005  250000
-- POL-1004  Kavya Nair   1007   15000
```

**Replacing a scalar UDF with an inline TVF + CROSS APPLY** is a classic tuning trick for pre-2019 servers (or functions that cannot be inlined):

```sql
CREATE OR ALTER FUNCTION dbo.itvf_ApprovalPercent (@Amount DECIMAL(12,2), @ApprovedAmount DECIMAL(12,2))
RETURNS TABLE
AS
RETURN
(
    SELECT CASE WHEN @ApprovedAmount IS NULL OR @Amount = 0 THEN NULL
                ELSE CAST(@ApprovedAmount * 100.0 / @Amount AS DECIMAL(5,2))
           END AS ApprovalPct
);
GO

SELECT c.ClaimId, a.ApprovalPct
FROM dbo.Claims c
CROSS APPLY dbo.itvf_ApprovalPercent(c.Amount, c.ApprovedAmount) a;
-- Same values as fn_ApprovalPercent, but expanded inline: set-based and parallel-capable.
```

## 7. SCHEMABINDING

`WITH SCHEMABINDING` binds the function to the objects it references, so those objects cannot be dropped or altered in a way that would break it.

```sql
CREATE OR ALTER FUNCTION dbo.fn_PolicyClaimTotal (@PolicyId INT)
RETURNS DECIMAL(12,2)
WITH SCHEMABINDING
AS
BEGIN
    RETURN (SELECT ISNULL(SUM(Amount), 0)
            FROM dbo.Claims                     -- two-part names are required
            WHERE PolicyId = @PolicyId);
END;
GO

SELECT dbo.fn_PolicyClaimTotal(3);   -- 310000.00
SELECT dbo.fn_PolicyClaimTotal(4);   --  15000.00

ALTER TABLE dbo.Claims DROP COLUMN Amount;
-- ERROR: the object 'fn_PolicyClaimTotal' is dependent on column 'Amount'.
```

**Rules and benefits**

- All referenced objects must use **two-part names** (`dbo.Claims`), and `SELECT *` is not allowed.
- Referenced objects cannot be dropped, and referenced columns cannot be altered or dropped, until the function is changed or dropped.
- Required for a function to be marked **deterministic**, and therefore for use in **indexed views** and **persisted, indexed computed columns**.
- For scalar UDFs that do **not** access data, schemabinding lets SQL Server know they don't touch tables, which can remove unnecessary "Halloween protection" spools in update plans. A good default for pure calculation functions.

## 8. Deterministic vs Non-Deterministic

A function is **deterministic** if it always returns the same result for the same inputs (and same database state). Non-deterministic functions can return different results each call.

| Deterministic | Non-deterministic |
| --- | --- |
| `ABS`, `ROUND`, `ISNULL`, `COALESCE`, `DATEADD`, `DATEDIFF`, `LEN`, `UPPER` | `GETDATE`, `SYSDATETIME`, `NEWID`, `RAND`, `@@ROWCOUNT` |
| `dbo.fn_ApprovalPercent` (if schema-bound) | Any UDF calling `GETDATE()` |

```sql
CREATE OR ALTER FUNCTION dbo.fn_ApprovalPercent (@Amount DECIMAL(12,2), @ApprovedAmount DECIMAL(12,2))
RETURNS DECIMAL(5,2)
WITH SCHEMABINDING
AS
BEGIN
    IF @ApprovedAmount IS NULL OR @Amount = 0 RETURN NULL;
    RETURN CAST(@ApprovedAmount * 100.0 / @Amount AS DECIMAL(5,2));
END;
GO

SELECT OBJECTPROPERTY(OBJECT_ID('dbo.fn_ApprovalPercent'), 'IsDeterministic');  -- 1
-- Without SCHEMABINDING the same function reports 0.
```

**Why it matters**

- Only deterministic functions can be used in **indexed views** and in **computed columns that are PERSISTED or indexed**.
- `NEWID()` and `RAND()` are side-effecting and **cannot be used inside a UDF at all**. `GETDATE()` is allowed (SQL Server 2005+), but makes the function non-deterministic and blocks scalar inlining.

```sql
-- Deterministic + schema-bound -> can be persisted and indexed
ALTER TABLE dbo.Claims
ADD ApprovalPct AS dbo.fn_ApprovalPercent(Amount, ApprovedAmount) PERSISTED;

ALTER TABLE dbo.Claims DROP COLUMN ApprovalPct;   -- remove it again to keep the sample data unchanged
```

## 9. Restrictions on Functions

Functions must not change the state of the database. SQL Server enforces this:

| Not allowed in a UDF | Error / alternative |
| --- | --- |
| `INSERT`, `UPDATE`, `DELETE`, `MERGE` on tables | Only on the function's own table variables; use a procedure |
| `TRY ... CATCH` | Not allowed; validate inputs with `IF` and return NULL |
| `THROW`, `RAISERROR` | Not allowed; a common trick is `CAST('error text' AS INT)` to force a conversion error, but prefer returning NULL |
| Temporary tables (`#t`) | Use table variables (`DECLARE @t TABLE`) |
| Dynamic SQL (`EXEC (@sql)`, `sp_executesql`) | Not allowed; use a procedure |
| Calling stored procedures | Only extended stored procedures |
| `NEWID()`, `RAND()`, `PRINT` | "Invalid use of a side-effecting operator" |
| `BEGIN TRAN`, `COMMIT`, `SET` options | Not allowed |
| `OUTPUT` parameters | Not supported; return a table instead |
| More than one result set | Exactly one return value or table |

Also: scalar UDFs called with `dbo.` (schema required), maximum 1,024 parameters, and nesting limited to 32 levels.

## 10. Performance Comparison

| Approach | How it runs | Estimates | Parallel plans | Verdict |
| --- | --- | --- | --- | --- |
| Inline expression in the query | Set-based | Accurate | Yes | Fastest, but logic is repeated |
| Inline TVF (+ CROSS APPLY) | Expanded like a view | Accurate | Yes | Best reusable option |
| Scalar UDF, inlined (2019+) | Rewritten as an expression | Accurate | Yes | Good, if `is_inlineable = 1` |
| Scalar UDF, not inlined | Once per row | Hidden cost | No (whole query serial) | Avoid on large row counts |
| Multi-statement TVF | Fills a table variable | Guess (1/100) or interleaved (2017+) | Limited | Use only when needed |
| Scalar UDF that reads tables, not inlined | A query per row | Hidden | No | Worst; rewrite as a join or iTVF |

Quick test pattern:

```sql
SET STATISTICS TIME, IO ON;
SELECT ClaimId, dbo.fn_ApprovalPercent(Amount, ApprovedAmount) FROM dbo.Claims;
SELECT c.ClaimId, a.ApprovalPct FROM dbo.Claims c
CROSS APPLY dbo.itvf_ApprovalPercent(c.Amount, c.ApprovedAmount) a;
SET STATISTICS TIME, IO OFF;
-- On 7 rows both are instant; compare on a large table, and compare actual plans.
```

## 11. Function vs Stored Procedure

| | User-defined function | Stored procedure |
| --- | --- | --- |
| Purpose | Compute and return a value or table | Perform an operation (often changing data) |
| Return | Exactly one scalar or one table | 0..n result sets, OUTPUT params, INT return code |
| Use in `SELECT`, `WHERE`, `JOIN`, `APPLY` | Yes | No |
| Called with `EXEC` | Possible for scalar, rarely used | Yes, the normal way |
| Modify table data | No | Yes |
| Transactions | No | Yes |
| TRY/CATCH, THROW | No | Yes |
| Temp tables | No (table variables only) | Yes |
| Dynamic SQL | No | Yes |
| Call the other kind | Can call functions only | Can call functions and procedures |
| Parameter defaults | Need `DEFAULT` keyword in the call | Can be omitted |
| Plan caching | Inline TVFs/inlined scalars become part of the caller's plan | Own cached plan |

Rule of thumb: **function for a reusable expression or parameterized view inside a query; procedure for actions and business operations.**

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Three UDF types: scalar, inline TVF, multi-statement TVF. Inline TVFs perform best.
- Scalar UDFs must be called with the schema name and need `DEFAULT` for defaulted parameters.
- Before 2019 (or when not inlineable), scalar UDFs run per row, block parallelism and hide their cost.
- Scalar UDF inlining needs SQL Server 2019+ and compatibility level 150+; check `sys.sql_modules.is_inlineable`.
- MSTVFs return table variables with poor estimates; interleaved execution (2017+) helps.
- Use `CROSS APPLY` to call a TVF per row; `OUTER APPLY` keeps rows with no results.
- `SCHEMABINDING` protects dependencies and is required for determinism, indexed views and persisted computed columns.
- Functions cannot change data, use TRY/CATCH, temp tables, dynamic SQL, `NEWID()` or `RAND()`.

**Cheat sheet**

```sql
-- Scalar
CREATE OR ALTER FUNCTION dbo.fn_X (@a INT, @b INT = 0)
RETURNS INT
WITH SCHEMABINDING            -- optional; INLINE = ON | OFF (2019+)
AS
BEGIN
    RETURN @a + @b;
END;
GO
SELECT dbo.fn_X(1, DEFAULT);

-- Inline TVF
CREATE OR ALTER FUNCTION dbo.fn_T (@HospitalId INT)
RETURNS TABLE
AS
RETURN (SELECT ClaimId, Amount FROM dbo.Claims WHERE HospitalId = @HospitalId);
GO

-- Multi-statement TVF
CREATE OR ALTER FUNCTION dbo.fn_M (@x INT)
RETURNS @r TABLE (Id INT)
AS
BEGIN
    INSERT @r VALUES (@x);
    RETURN;
END;
GO

SELECT h.Name, t.* FROM dbo.Hospitals h CROSS APPLY dbo.fn_T(h.HospitalId) t;
SELECT h.Name, t.* FROM dbo.Hospitals h OUTER APPLY dbo.fn_T(h.HospitalId) t;

SELECT OBJECT_NAME(object_id), is_inlineable FROM sys.sql_modules WHERE is_inlineable IS NOT NULL;
SELECT OBJECTPROPERTY(OBJECT_ID('dbo.fn_X'), 'IsDeterministic');
DROP FUNCTION IF EXISTS dbo.fn_X;
```

**Checklist**

- [ ] Write a scalar function and call it with a DEFAULT parameter
- [ ] Explain why scalar UDFs were slow before 2019 and what inlining changes
- [ ] Check whether a function is inlineable
- [ ] Write an inline TVF and use it with CROSS APPLY and OUTER APPLY
- [ ] Write a multi-statement TVF and explain its estimate problem
- [ ] Rewrite a scalar UDF as an inline TVF
- [ ] Make a function schema-bound and deterministic, and use it in a persisted computed column
- [ ] List what is not allowed inside a function
- [ ] Compare functions with stored procedures

**Interview questions (short answers)**

1. **What types of UDFs exist in SQL Server?** Scalar functions, inline table-valued functions and multi-statement table-valued functions (plus CLR functions).
2. **Inline vs multi-statement TVF?** Inline is a single SELECT expanded into the caller's plan with real estimates; multi-statement fills a table variable and is a black box with poor estimates.
3. **Why were scalar UDFs slow?** They execute once per row, prevent parallel plans and hide their real cost from the optimizer and statistics output.
4. **What is scalar UDF inlining?** A SQL Server 2019+ feature (compat level 150) that rewrites eligible scalar UDFs into expressions inside the calling query.
5. **Can a function modify table data?** No, only its own table variables. Use a stored procedure.
6. **Can you use TRY/CATCH in a function?** No.
7. **Can you use temp tables in a function?** No; use table variables.
8. **Can you call a stored procedure from a function?** No (except extended stored procedures).
9. **What does CROSS APPLY do?** Evaluates a table expression for each row of the left input and returns matching combinations, like an inner join.
10. **CROSS APPLY vs OUTER APPLY?** OUTER APPLY keeps left rows with no function results, returning NULLs, like a left join.
11. **What does SCHEMABINDING do?** Prevents referenced objects and columns from being dropped or altered while the function depends on them; needed for determinism and indexed views.
12. **What is a deterministic function?** One that always returns the same result for the same input, e.g. ABS; GETDATE is non-deterministic.
13. **Why can't you use NEWID() in a function?** It is a side-effecting operator, which is not allowed inside UDFs.
14. **Why must you write DEFAULT when calling a function?** Function parameters with defaults cannot be omitted; the DEFAULT keyword must be passed explicitly.
15. **Function or stored procedure for "approve a claim"?** Stored procedure: it changes data and needs a transaction and error handling.
