# Temp Tables, Table Variables & TVPs

Ways to hold intermediate results in SQL Server: local and global temporary tables, table variables, how they differ (statistics, indexes, transactions, recompiles, scope), table variable deferred compilation in SQL Server 2019+, user-defined table types and table-valued parameters (TVPs), and how to choose between a CTE, a temp table and a table variable.

All examples use the **Sample Database** (TechNotesDb).

## 1. Local Temporary Tables (#temp)

A local temp table has a name starting with `#`. It is a real table created in the **tempdb** database, visible only to **your session** (connection).

```sql
CREATE TABLE #PolicyTotals (
    PolicyId    INT           NOT NULL PRIMARY KEY,
    ClaimCount  INT           NOT NULL,
    TotalAmount DECIMAL(12,2) NOT NULL
);

INSERT INTO #PolicyTotals (PolicyId, ClaimCount, TotalAmount)
SELECT PolicyId, COUNT(*), SUM(Amount)
FROM dbo.Claims
GROUP BY PolicyId;

SELECT * FROM #PolicyTotals;
-- PolicyId  ClaimCount  TotalAmount
-- 1         2           165000.00
-- 2         2           115000.00
-- 3         2           310000.00
-- 4         1            15000.00
```

**SELECT ... INTO** creates and fills the table in one step, taking column types from the query:

```sql
DROP TABLE IF EXISTS #PolicyTotals;            -- SQL Server 2016+

SELECT PolicyId, COUNT(*) AS ClaimCount, SUM(Amount) AS TotalAmount
INTO #PolicyTotals
FROM dbo.Claims
GROUP BY PolicyId;

-- Use it like any table: join, filter, index, update
SELECT pt.Name, t.TotalAmount
FROM #PolicyTotals t
JOIN dbo.Policies p  ON p.PolicyId   = t.PolicyId
JOIN dbo.Patients pt ON pt.PatientId = p.PatientId
WHERE t.TotalAmount > 100000
ORDER BY t.TotalAmount DESC;
-- Arjun Mehta  310000.00
-- Ravi Kumar   165000.00
-- Sunita Shah  115000.00

CREATE NONCLUSTERED INDEX IX_PT_Total ON #PolicyTotals (TotalAmount);   -- indexes any time
```

**Scope and lifetime of #temp tables**

- Created in a **batch / ad-hoc session**: lives until the session closes or you `DROP` it.
- Created **inside a stored procedure**: dropped automatically when that procedure ends.
- **Visible to nested procedures** called by the procedure (or session) that created it. The caller cannot see a temp table created inside a procedure it called.
- Two sessions can each have their own `#PolicyTotals`; SQL Server appends a unique suffix to the real name in tempdb.
- Check existence with `OBJECT_ID('tempdb..#PolicyTotals')`.

```sql
IF OBJECT_ID('tempdb..#PolicyTotals') IS NOT NULL
    DROP TABLE #PolicyTotals;          -- pre-2016 pattern; DROP TABLE IF EXISTS is simpler
```

Good practice: drop temp tables explicitly when you are done with them in long scripts, so tempdb space is released early.

## 2. Global Temporary Tables (##temp)

A global temp table starts with `##` and is visible to **all sessions**.

```sql
-- Session 1
SELECT ClaimId, Amount, Status
INTO ##PendingClaims
FROM dbo.Claims
WHERE Status = 'Pending';

-- Session 2 (another query window) can read it
SELECT * FROM ##PendingClaims;
-- 1002  120000  Pending
-- 1007   15000  Pending
```

**Lifetime:** dropped automatically when the session that created it ends **and** no other session is still using it.

| | Local `#temp` | Global `##temp` |
| --- | --- | --- |
| Visible to | Creating session (and nested procedures) | Every session |
| Name clash between sessions | No (unique suffix added) | Yes: one name per server |
| Dropped when | Session ends / proc ends / DROP | Creator ends and no one is using it / DROP |
| Typical use | Almost all temp work | Rare: sharing data between sessions or tools for a short time |

Global temp tables are rarely the right choice in application code: name collisions and security (anyone can read them) are real issues. Azure SQL Database also supports database-scoped global temp tables.

## 3. Table Variables (@t)

A table variable is declared like a variable with a `TABLE` type. Despite the myth, it is **also stored in tempdb** (it may stay in memory when small, exactly like a small temp table).

```sql
DECLARE @HighClaims TABLE (
    ClaimId INT           NOT NULL PRIMARY KEY,     -- constraints are allowed
    Amount  DECIMAL(12,2) NOT NULL,
    Status  VARCHAR(10)   NOT NULL,
    INDEX IX_Amount NONCLUSTERED (Amount)           -- inline index (SQL Server 2014+)
);

INSERT INTO @HighClaims (ClaimId, Amount, Status)
SELECT ClaimId, Amount, Status
FROM dbo.Claims
WHERE Amount >= 60000;

SELECT * FROM @HighClaims ORDER BY Amount DESC;
-- 1005  250000  Settled
-- 1002  120000  Pending
-- 1004   85000  Rejected
-- 1006   60000  Settled
```

**Rules**

- Scope is the **batch**, procedure or function where it is declared. After `GO` it is gone; nested procedures cannot see it.
- No `ALTER TABLE` and no `CREATE INDEX` after declaration: define keys and indexes **inline** in the `DECLARE`.
- Cannot use `SELECT ... INTO @t`; use `INSERT INTO @t SELECT ...`.
- Must be aliased in joins when referencing columns: `FROM @HighClaims h JOIN dbo.Claims c ON c.ClaimId = h.ClaimId`.
- Can be used inside functions (temp tables cannot).
- **No column statistics**, only a row count (see section 5).

## 4. Transactions and Rollback Behaviour

This is the most surprising difference: **table variables ignore ROLLBACK**. They are not part of user transactions, while temp tables are.

```sql
CREATE TABLE #Log (Msg VARCHAR(50));
DECLARE @Log TABLE (Msg VARCHAR(50));

BEGIN TRANSACTION;
    INSERT INTO #Log VALUES ('approve 1007');
    INSERT INTO @Log VALUES ('approve 1007');
ROLLBACK TRANSACTION;

SELECT COUNT(*) AS TempRows  FROM #Log;   -- 0  (rolled back)
SELECT COUNT(*) AS TableVarRows FROM @Log;   -- 1  (survived the rollback)

DROP TABLE #Log;
```

This is useful for **error logging**: collect messages in a table variable inside a transaction, roll back, then write the log to a permanent table.

```sql
DECLARE @Errors TABLE (ClaimId INT, ErrorMessage NVARCHAR(4000));

BEGIN TRY
    BEGIN TRANSACTION;
    UPDATE dbo.Claims SET Status = 'Closed' WHERE ClaimId = 1007;   -- violates the CHECK constraint
    COMMIT;
END TRY
BEGIN CATCH
    INSERT INTO @Errors VALUES (1007, ERROR_MESSAGE());
    IF @@TRANCOUNT > 0 ROLLBACK;
END CATCH;

SELECT ClaimId, LEFT(ErrorMessage, 60) AS Msg FROM @Errors;
-- 1007  The UPDATE statement conflicted with the CHECK constraint ...
-- (the row is still there after ROLLBACK; insert it into an ErrorLog table now)
```

## 5. Statistics, Estimates and Table Variable Deferred Compilation (2019+)

**Temp tables** get statistics like normal tables (auto-created and auto-updated). The optimizer knows how many rows there are and how values are distributed, so it chooses good join types and memory grants.

**Table variables** have **no statistics**. Historically the optimizer assumed they hold **1 row**, whatever they really contain. With 1 row assumed, it picks Nested Loops and tiny memory grants; with 100,000 real rows, this is very slow.

**Table variable deferred compilation** (SQL Server 2019+, compatibility level 150+): compilation of a statement that uses a table variable is deferred until its first execution, so the optimizer uses the **actual row count** at that point.

```sql
ALTER DATABASE TechNotesDb SET COMPATIBILITY_LEVEL = 160;   -- SQL Server 2022 (150 for 2019)
```

| Version / setting | Estimated rows for a table variable |
| --- | --- |
| Before 2019, or compat level below 150 | 1 |
| 2019+ with compat level 150+ | Actual row count at first compile |
| With `OPTION (RECOMPILE)` (any version) | Actual row count at that compile |

Limits that remain even in 2019+:

- Still **no column statistics**: the optimizer knows how many rows, not what values they contain, so filters and joins on the table variable are still guessed.
- The row count is fixed at first compile and reused, which behaves like parameter sniffing when later calls hold very different row counts.

## 6. Differences: Temp Table vs Table Variable

| | Local temp table `#t` | Table variable `@t` |
| --- | --- | --- |
| Stored in | tempdb | tempdb (not "memory only") |
| Scope | Session, or procedure + nested procs | Batch / procedure / function only |
| Created with | `CREATE TABLE`, `SELECT INTO` | `DECLARE @t TABLE (...)` |
| Statistics | Yes, auto-created and updated | No column stats; row count only (deferred compilation 2019+) |
| Indexes | Any, any time (`CREATE INDEX`) | Inline in DECLARE only (PK, UNIQUE, `INDEX` 2014+) |
| `ALTER TABLE` | Yes | No |
| Affected by `ROLLBACK` | Yes | **No** |
| Causes recompiles | Yes, as rows change past thresholds | No (fewer recompiles) |
| Parallel plans when modifying | Yes | No (inserts into `@t` are serial) |
| Usable in functions | No | Yes |
| `SELECT ... INTO` | Yes | No |
| Locking / logging | Normal (minimal, but present) | Lighter |
| Best for | Larger or reused intermediate results, needs indexes/stats | Small sets (roughly up to hundreds of rows), functions, logs that survive rollback |

Both are **cached** by SQL Server when created in procedures under certain conditions (no DDL after creation, no named constraints), which reduces tempdb allocation overhead for frequently called procedures.

**Memory-optimized table variables** (SQL Server 2014+, In-Memory OLTP): declared from a memory-optimized table type; they avoid tempdb entirely and suit very high-frequency procedures.

## 7. User-Defined Table Types and Table-Valued Parameters

A **user-defined table type** is a reusable table definition. Its main use is a **table-valued parameter (TVP)**: passing a whole set of rows to a procedure or function in one call.

**Passing a list of claim IDs**

```sql
CREATE TYPE dbo.ClaimIdList AS TABLE (
    ClaimId INT NOT NULL PRIMARY KEY
);
GO

CREATE OR ALTER PROCEDURE dbo.usp_GetClaimsByIds
    @ClaimIds dbo.ClaimIdList READONLY             -- READONLY is mandatory
AS
BEGIN
    SET NOCOUNT ON;

    SELECT c.ClaimId, c.Amount, c.Status
    FROM dbo.Claims c
    JOIN @ClaimIds i ON i.ClaimId = c.ClaimId
    ORDER BY c.ClaimId;
END;
GO

DECLARE @ids dbo.ClaimIdList;
INSERT INTO @ids (ClaimId) VALUES (1001), (1004), (1007), (9999);

EXEC dbo.usp_GetClaimsByIds @ClaimIds = @ids;
-- ClaimId  Amount  Status
-- 1001      45000  Settled
-- 1004      85000  Rejected
-- 1007      15000  Pending
-- (9999 does not exist, so it is simply not returned)
```

**Passing rows with several columns: bulk approval**

```sql
CREATE TYPE dbo.ClaimDecisionList AS TABLE (
    ClaimId        INT           NOT NULL PRIMARY KEY,
    ApprovedAmount DECIMAL(12,2) NOT NULL
);
GO

CREATE OR ALTER PROCEDURE dbo.usp_ApproveClaims
    @Decisions dbo.ClaimDecisionList READONLY
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE c
    SET    c.Status = 'Approved',
           c.ApprovedAmount = d.ApprovedAmount
    FROM dbo.Claims c
    JOIN @Decisions d ON d.ClaimId = c.ClaimId
    WHERE c.Status = 'Pending'                               -- only pending claims
      AND d.ApprovedAmount BETWEEN 0 AND c.Amount;           -- sane amounts only

    SELECT @@ROWCOUNT AS ClaimsApproved;
END;
GO

DECLARE @d dbo.ClaimDecisionList;
INSERT INTO @d VALUES (1002, 100000), (1007, 15000), (1001, 45000);   -- 1001 is already Settled

EXEC dbo.usp_ApproveClaims @Decisions = @d;
-- ClaimsApproved
-- 2                 (1002 and 1007; 1001 skipped)
```

(This changes the sample data; rerun the seed script to reset.)

**Calling from C# with a DataTable**

```csharp
var ids = new DataTable();
ids.Columns.Add("ClaimId", typeof(int));          // columns are matched by ORDINAL, not name
foreach (var id in new[] { 1001, 1004, 1007 })
    ids.Rows.Add(id);

using var conn = new SqlConnection(connectionString);
using var cmd  = new SqlCommand("dbo.usp_GetClaimsByIds", conn)
{
    CommandType = CommandType.StoredProcedure
};
var p = cmd.Parameters.AddWithValue("@ClaimIds", ids);
p.SqlDbType = SqlDbType.Structured;               // marks it as a TVP
p.TypeName  = "dbo.ClaimIdList";                  // the SQL table type

conn.Open();
using var reader = cmd.ExecuteReader();
// Dapper: new { ClaimIds = ids.AsTableValuedParameter("dbo.ClaimIdList") }
// For large streams, pass IEnumerable<SqlDataRecord> instead of a DataTable.
```

**TVP rules and tips**

- TVPs must be `READONLY`: you cannot insert, update or delete inside the procedure (copy to a temp table if you need to).
- You cannot `ALTER TYPE`; to change a type you must drop the procedures using it, drop and recreate the type, then recreate the procedures.
- A TVP behaves like a table variable: no column statistics. Its row count is known at compile time (from the first call) and reused with the cached plan.
- Grant `EXECUTE ON TYPE::dbo.ClaimIdList` to callers who are not the owner.
- TVPs are far better than looping in the application with one call per row, and better than building `IN (1,2,3...)` strings (no injection, one cached plan).

**Alternatives for passing lists**

| Method | Notes |
| --- | --- |
| TVP | Typed, indexed (PK), efficient, needs a type in the database |
| `STRING_SPLIT(@csv, ',')` (2016+) | Simple; strings only; `enable_ordinal` for order in 2022+ |
| `OPENJSON(@json)` (2016+) | Flexible, multi-column, good from APIs |
| XML parameter | Older approach, verbose |
| Many calls in a loop | Slowest: one round trip per row |

```sql
-- STRING_SPLIT alternative
SELECT c.ClaimId, c.Amount
FROM dbo.Claims c
JOIN STRING_SPLIT('1001,1004,1007', ',') s ON c.ClaimId = CAST(s.value AS INT);
-- 1001  45000
-- 1004  85000
-- 1007  15000
```

## 8. CTE vs Temp Table vs Table Variable

A **CTE** (`WITH x AS (...)`) is not stored at all: it is a named subquery that is expanded into the statement that uses it. Each reference runs the query again.

```sql
-- CTE: one statement, no storage
WITH HospitalTotals AS (
    SELECT HospitalId, SUM(Amount) AS Total
    FROM dbo.Claims
    GROUP BY HospitalId
)
SELECT h.Name, t.Total
FROM HospitalTotals t
JOIN dbo.Hospitals h ON h.HospitalId = t.HospitalId
ORDER BY t.Total DESC;
-- Apollo Plus  310000.00
-- Lifeline     150000.00
-- City Care    145000.00
```

| | CTE | Temp table `#t` | Table variable `@t` |
| --- | --- | --- | --- |
| Materialized (stored) | No | Yes | Yes |
| Lives for | One statement | Session / procedure | Batch / procedure |
| Reused across statements | No | Yes | Yes |
| Statistics | Uses base table stats | Yes | No (row count only) |
| Indexes | Base table indexes | Any | Inline only |
| Recursion | Yes (recursive CTE) | No | No |
| Rolled back | n/a | Yes | No |
| Use in a view or inline TVF | Yes | No | No |

**How to choose**

- **CTE:** readability within a single statement, recursion, or when the optimizer should see the whole query. Avoid referencing an expensive CTE several times (it is recomputed each time).
- **Temp table:** intermediate results used by several statements, large row counts, when you need indexes or statistics, or to **break a huge query into steps** so each gets a good plan. This is the most common tuning fix for monster queries.
- **Table variable:** small sets, inside functions, to avoid recompiles in very frequently called procedures, or when data must survive a rollback.
- **TVP:** passing a set of rows from the application or between procedures.

When unsure for anything more than a few hundred rows, start with a **temp table**.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `#temp` is session-scoped (or procedure-scoped) and visible to nested procedures; `##temp` is visible to all sessions.
- Temp tables and table variables both live in tempdb.
- Table variables have no column statistics; before 2019 they are estimated at 1 row. Deferred compilation (2019+, compat 150) uses the real row count at first compile.
- Table variables are not affected by ROLLBACK; temp tables are.
- Table variables need indexes declared inline; temp tables can be indexed and altered any time.
- Temp tables can cause recompiles; table variables do not.
- TVPs use a user-defined table type, must be READONLY, and are passed from C# with `SqlDbType.Structured` and `TypeName`.
- CTEs are not materialized; use a temp table to store and reuse results.

**Cheat sheet**

```sql
-- Local temp table
CREATE TABLE #t (Id INT PRIMARY KEY, Amount DECIMAL(12,2));
SELECT ClaimId, Amount INTO #t2 FROM dbo.Claims;
CREATE INDEX IX_t2_Amount ON #t2 (Amount);
DROP TABLE IF EXISTS #t, #t2;
IF OBJECT_ID('tempdb..#t') IS NOT NULL DROP TABLE #t;

-- Global temp table
SELECT * INTO ##Shared FROM dbo.Claims WHERE Status = 'Pending';

-- Table variable
DECLARE @t TABLE (Id INT PRIMARY KEY, Amount DECIMAL(12,2), INDEX IX_Amt (Amount));
INSERT INTO @t SELECT ClaimId, Amount FROM dbo.Claims;

-- Table type + TVP
CREATE TYPE dbo.ClaimIdList AS TABLE (ClaimId INT NOT NULL PRIMARY KEY);
GO
CREATE OR ALTER PROCEDURE dbo.usp_P @Ids dbo.ClaimIdList READONLY AS
    SELECT c.* FROM dbo.Claims c JOIN @Ids i ON i.ClaimId = c.ClaimId;
GO
DECLARE @ids dbo.ClaimIdList; INSERT @ids VALUES (1001), (1002);
EXEC dbo.usp_P @Ids = @ids;
DROP TYPE dbo.ClaimIdList;     -- only after dropping procedures that use it
```

**Checklist**

- [ ] Create a #temp table with CREATE TABLE and with SELECT INTO
- [ ] Explain the scope of #temp in a session, in a procedure, and in nested procedures
- [ ] Explain when a ##global temp table is dropped
- [ ] Declare a table variable with a primary key and an inline index
- [ ] Demonstrate that a table variable survives ROLLBACK
- [ ] Explain the 1-row estimate and table variable deferred compilation
- [ ] Recite the temp table vs table variable differences table
- [ ] Create a table type and pass a TVP to a procedure from T-SQL and from C#
- [ ] Choose between a CTE, temp table and table variable for a given problem

**Interview questions (short answers)**

1. **Difference between #temp and ##temp?** #temp is visible only to the creating session (and its nested procedures); ##temp is visible to all sessions and dropped when the creator ends and nobody uses it.
2. **Where are table variables stored?** In tempdb, like temp tables; small ones may stay in memory, just as small temp tables do.
3. **Do table variables have statistics?** No column statistics; only a row count, used by deferred compilation in 2019+.
4. **What estimate does the optimizer use for a table variable?** 1 row before SQL Server 2019 (or compat below 150); the actual row count at first compile with deferred compilation.
5. **Does ROLLBACK undo changes to a table variable?** No. Temp table changes are rolled back; table variable changes are not.
6. **Can you create an index on a table variable?** Only inline in the DECLARE (PRIMARY KEY, UNIQUE, or INDEX in 2014+); not with CREATE INDEX afterwards.
7. **Can you use a temp table inside a function?** No; functions can only use table variables.
8. **What is a table-valued parameter?** A parameter of a user-defined table type that passes a set of rows to a procedure or function; it must be READONLY.
9. **How do you pass a TVP from C#?** Pass a DataTable (or IEnumerable<SqlDataRecord>) with SqlDbType.Structured and TypeName set to the table type name.
10. **Can you modify a TVP inside the procedure?** No, it is READONLY; copy it into a temp table if you need to change it.
11. **Is a CTE stored like a temp table?** No, it is expanded inline into the statement and recomputed for each reference.
12. **When would you choose a temp table over a CTE?** When results are reused in several statements, are large, need indexes or statistics, or to split a complex query into simpler steps.
13. **Why can temp tables cause recompiles?** Their statistics change as rows are added, and crossing modification thresholds triggers statement recompilation.
14. **When is a temp table created in a procedure dropped?** Automatically when the procedure finishes.
15. **Can a nested procedure see the caller's table variable?** No; table variables are scoped to their batch. It can see the caller's #temp table, or receive the data as a TVP.
