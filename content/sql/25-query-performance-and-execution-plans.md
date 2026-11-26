# Query Performance & Execution Plans

How to find out why a query is slow and fix it: estimated vs actual execution plans, the common plan operators, `SET STATISTICS IO/TIME` and logical reads, SARGability, statistics, parameter sniffing, Query Store, set-based code instead of cursors, over-fetching, useful DMVs, a step-by-step tuning checklist, and a table of common anti-patterns.

All examples use the **Sample Database** (TechNotesDb). Because the sample tables are tiny, every query is instant and the optimizer often prefers scans. Where numbers or plan shapes are described "on a large table", imagine `Claims` holding a few million rows; those figures are illustrative.

## 1. How SQL Server Runs a Query

```mermaid
flowchart LR
    A["SQL text"] --> B["Parse<br/>(syntax)"]
    B --> C["Bind / Algebrize<br/>(names, types)"]
    C --> D{"Plan in cache?"}
    D -- yes --> F["Execute"]
    D -- no --> E["Optimize<br/>(cost-based, uses statistics)"]
    E --> G["Cache plan"] --> F
```

- The **query optimizer** is **cost-based**: it generates candidate plans and picks the one with the lowest *estimated* cost.
- Estimates come from **statistics** (row counts and value distributions). Bad estimates lead to bad plans; most tuning comes down to helping the optimizer estimate correctly and giving it good indexes.
- Plans are **cached** and reused, so compile cost is paid once, but a plan built for one parameter value may be poor for another (parameter sniffing).

## 2. Estimated vs Actual Execution Plans

| | Estimated plan | Actual plan |
| --- | --- | --- |
| How (SSMS) | Ctrl+L / "Display Estimated Execution Plan" | Ctrl+M / "Include Actual Execution Plan", then run |
| Query executed? | No | Yes |
| Shows | Plan shape, estimated rows and costs | Same plan plus **actual rows**, executions, warnings, runtime stats (2016 SP1+ includes per-operator time and I/O) |
| Use when | Query is long-running or changes data | You can run it; best for diagnosis |
| T-SQL | `SET SHOWPLAN_XML ON` | `SET STATISTICS XML ON` |

**Reading a plan**

- Read **right to left, top to bottom**: data flows from the right-most operators (data access) to the left-most (`SELECT`).
- Arrow thickness shows row counts.
- Each operator's **cost %** is an *estimate*, even in an actual plan. Do not trust it blindly.
- Compare **Estimated Number of Rows** with **Actual Number of Rows**. A large gap (10x or more) is the most important clue: it points to stale statistics, non-SARGable predicates, table variables, parameter sniffing or complex expressions.
- Look for **warnings** (yellow triangle): implicit conversion, spill to tempdb, missing statistics, excessive memory grant, missing index (green text).

```sql
-- Get the actual plan as XML for a query
SET STATISTICS XML ON;
SELECT ClaimId, Amount FROM dbo.Claims WHERE PolicyId = 3;
SET STATISTICS XML OFF;
```

Also useful: `sys.dm_exec_query_statistics_xml(session_id)` (2016 SP1+) for the live plan of a running query, and **Live Query Statistics** in SSMS.

## 3. Common Plan Operators

**Data access**

| Operator | Meaning | Good or bad? |
| --- | --- | --- |
| **Clustered Index Seek** | Navigate the clustered index to specific key(s) | Good for selective lookups |
| **Index Seek** (nonclustered) | Navigate a nonclustered index | Good; check if a lookup follows |
| **Clustered Index Scan** | Read every row of the table | Fine for small tables or most-rows queries; suspicious for selective ones |
| **Index Scan** | Read every row of a nonclustered index | Cheaper than a table scan, still all rows |
| **Table Scan** | Read every row of a heap | Usually means a missing clustered index |
| **Key Lookup** (clustered) / **RID Lookup** (heap) | Fetch extra columns per row found by a nonclustered seek | Fine for few rows; for many, add INCLUDE columns (covering index) |

**Joins**

| Operator | How it works | Best when |
| --- | --- | --- |
| **Nested Loops** | For each outer row, look up matching inner rows | Small outer input + indexed inner side |
| **Merge Join** | Walks two inputs already sorted on the join key | Both inputs large and sorted (e.g. both clustered on the key) |
| **Hash Match** | Builds a hash table from the smaller input, probes with the other | Large, unsorted inputs, no useful index; needs memory (can spill) |

**Other**

| Operator | Meaning / watch for |
| --- | --- |
| **Sort** | Sorting for ORDER BY, merge join, DISTINCT, windowing. Expensive on large sets; needs memory, may spill. An index in the right order removes it |
| **Hash Match (Aggregate)** / **Stream Aggregate** | GROUP BY. Stream needs sorted input; hash does not |
| **Compute Scalar** | Calculates expressions. Usually cheap; can hide scalar UDF cost |
| **Filter** | Rows removed after being read: often a sign a predicate could not be pushed into a seek |
| **Spool** (Table/Index Spool) | Temporary worktable stored and reused; often a sign of a missing index |
| **Parallelism** (Gather/Repartition Streams) | Query running on several threads |
| **Top** | `TOP` / `OFFSET-FETCH`; can stop a scan early |

**Example plan shapes on a large Claims table**

```sql
-- 1) Clustered Index Seek: PK lookup
SELECT * FROM dbo.Claims WHERE ClaimId = 1003;

-- 2) With IX_Claims_PolicyId (PolicyId) and no INCLUDE:
--    Index Seek + Key Lookup joined by Nested Loops
SELECT ClaimId, Amount, Status FROM dbo.Claims WHERE PolicyId = 3;
-- 1005  250000  Settled
-- 1006   60000  Settled

-- 3) Join + aggregate: often Hash Match (join) + Hash Match (aggregate) on big inputs
SELECT h.Name, SUM(c.Amount) AS Total
FROM dbo.Claims c
JOIN dbo.Hospitals h ON h.HospitalId = c.HospitalId
GROUP BY h.Name;
-- Apollo Plus  310000.00
-- City Care    145000.00
-- Lifeline     150000.00
```

## 4. SET STATISTICS IO / TIME and Logical Reads

```sql
SET STATISTICS IO, TIME ON;

SELECT ClaimId, Amount
FROM dbo.Claims
WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01';
-- 1001, 1002, 1003, 1004, 1007

SET STATISTICS IO, TIME OFF;
```

The **Messages** tab shows something like this (numbers vary by data and indexes):

```text
Table 'Claims'. Scan count 1, logical reads 2, physical reads 0, read-ahead reads 0, ...

 SQL Server Execution Times:
   CPU time = 0 ms,  elapsed time = 0 ms.
```

| Metric | Meaning |
| --- | --- |
| **Logical reads** | 8 KB pages read from memory (buffer pool). The most stable, comparable measure of work |
| Physical reads / read-ahead reads | Pages read from disk because they were not cached. Varies with cache state |
| Scan count | Number of seeks/scans started on that table (not necessarily full scans) |
| Worktable / Workfile | Temporary structures in tempdb for sorts, spools, hashes |
| CPU time | Processor time used |
| Elapsed time | Wall-clock time, including waiting (I/O, locks, network) |

**Why logical reads matter:** elapsed time depends on what else the server is doing and on the cache; logical reads measure the work your query does. When tuning, aim to **reduce logical reads** and compare before/after. On a large table, going from a scan (tens of thousands of reads) to a seek (single digits) is the typical win.

Tip: when a query touches many tables, total the logical reads per table and focus on the biggest one first. Run one query at a time so the output is easy to match to its statement.

## 5. SARGability

A predicate is **SARGable** when SQL Server can use it to **seek** an index. The rule is to keep the column bare: no functions, calculations or conversions on the column side.

**Functions on columns**

```sql
-- Not SARGable: YEAR() must be evaluated for every row -> scan
SELECT ClaimId FROM dbo.Claims WHERE YEAR(ClaimDate) = 2024;

-- SARGable: range on the bare column -> seek on an index on ClaimDate
SELECT ClaimId FROM dbo.Claims
WHERE ClaimDate >= '2024-01-01' AND ClaimDate < '2025-01-01';
-- 1005, 1006
```

**Implicit conversions.** `PolicyNo` is `VARCHAR(20)`. Comparing it with an `NVARCHAR` value (the default for .NET strings and `N'...'` literals) makes SQL Server convert the **column** to `NVARCHAR` because NVARCHAR has higher data type precedence:

```sql
SELECT PolicyId FROM dbo.Policies WHERE PolicyNo = N'POL-1003';   -- column converted (warning in plan)
SELECT PolicyId FROM dbo.Policies WHERE PolicyNo = 'POL-1003';    -- types match: clean seek
-- both return 3
```

With a SQL collation this forces a scan; with a Windows collation SQL Server can still seek using a computed range, but less efficiently. Either way the plan shows a `CONVERT_IMPLICIT` warning. Fix it at the source: in ADO.NET set `SqlDbType.VarChar` with the right size, in EF Core configure the column as `IsUnicode(false)`. The same problem occurs comparing `INT` columns with string values.

**Leading wildcards**

```sql
SELECT Name FROM dbo.Patients WHERE Name LIKE 'Ra%';      -- SARGable: seek on an index on Name
-- Ravi Kumar
SELECT Name FROM dbo.Patients WHERE Name LIKE '%Khan';    -- not SARGable: must scan every name
-- Imran Khan
```

For "contains" searches on large text use **Full-Text Search**, or a reversed persisted computed column for "ends with".

**OR across different columns**

```sql
-- Often a scan: one index cannot serve both conditions
SELECT ClaimId FROM dbo.Claims WHERE PolicyId = 4 OR HospitalId = 3;
-- 1005, 1006, 1007

-- Rewrite as UNION (each branch can seek its own index); UNION removes duplicates
SELECT ClaimId FROM dbo.Claims WHERE PolicyId = 4
UNION
SELECT ClaimId FROM dbo.Claims WHERE HospitalId = 3;
-- 1005, 1006, 1007
```

The optimizer can sometimes do this itself (index union), but not reliably. `OR` on the **same** column (`Status = 'Pending' OR Status = 'Approved'`, same as `IN`) is fine.

**Quick reference**

| Avoid | Prefer |
| --- | --- |
| `WHERE YEAR(ClaimDate) = 2025` | `WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01'` |
| `WHERE DATEDIFF(DAY, ClaimDate, GETDATE()) <= 30` | `WHERE ClaimDate >= DATEADD(DAY, -30, CAST(GETDATE() AS DATE))` |
| `WHERE Amount + 5000 > 100000` | `WHERE Amount > 95000` |
| `WHERE ISNULL(ApprovedAmount, 0) = 0` | `WHERE ApprovedAmount = 0 OR ApprovedAmount IS NULL` |
| `WHERE UPPER(Name) = 'RAVI KUMAR'` | `WHERE Name = 'Ravi Kumar'` (default collations are case-insensitive) |
| `WHERE SUBSTRING(PolicyNo, 1, 4) = 'POL-'` | `WHERE PolicyNo LIKE 'POL-%'` |
| `WHERE PolicyNo = N'...'` on a VARCHAR column | Match the column's data type |

## 6. Statistics and Auto-Update

**Statistics** describe the distribution of values in one or more columns: a **histogram** of up to 200 steps for the first column, a **density** vector, and the row count. The optimizer uses them to estimate how many rows each operator returns.

```sql
-- Statistics on a table and when they were last updated
SELECT s.name, s.auto_created, sp.last_updated, sp.rows, sp.modification_counter
FROM sys.stats s
CROSS APPLY sys.dm_db_stats_properties(s.object_id, s.stats_id) sp
WHERE s.object_id = OBJECT_ID('dbo.Claims');

-- Look inside one statistics object (histogram, density)
DBCC SHOW_STATISTICS ('dbo.Claims', 'IX_Claims_PolicyId');

-- Update manually
UPDATE STATISTICS dbo.Claims;                         -- all stats on the table, sampled
UPDATE STATISTICS dbo.Claims WITH FULLSCAN;           -- exact, more expensive
EXEC sp_updatestats;                                   -- every table in the database that needs it
```

**How they are created and maintained**

- Every index has statistics on its key columns.
- `AUTO_CREATE_STATISTICS` (default ON): single-column stats are created when a column is used in a predicate (names start with `_WA_Sys_`).
- `AUTO_UPDATE_STATISTICS` (default ON): stats are refreshed when enough rows change. Since SQL Server 2016 (compat 130+) the threshold is dynamic, roughly `SQRT(1000 * rows)` modifications for large tables, instead of the old 20% + 500 rows.
- `AUTO_UPDATE_STATISTICS_ASYNC` (default OFF): when ON, the query that triggers the update uses the old stats instead of waiting.
- Index **rebuild** updates its statistics with a full scan; **reorganize** does not.

**Symptoms of stale statistics:** estimated rows far from actual rows, a plan that suddenly got worse after a big data load, ascending keys (new dates beyond the histogram's last step estimated as almost no rows). Fix by updating stats after large loads, or scheduling stats maintenance.

## 7. Parameter Sniffing

When a parameterized query or stored procedure is first compiled, SQL Server **sniffs** the parameter values and builds a plan optimal for them. That plan is cached and reused for all later values.

**When it hurts:** skewed data. Suppose on a large table 1% of claims are `Pending` and 90% `Settled`.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_ClaimsByStatus @Status VARCHAR(10)
AS
SELECT ClaimId, PolicyId, Amount FROM dbo.Claims WHERE Status = @Status;
GO

EXEC dbo.usp_ClaimsByStatus @Status = 'Pending';   -- compiled for few rows: seek + key lookups
-- 1002  1  120000
-- 1007  4   15000
EXEC dbo.usp_ClaimsByStatus @Status = 'Settled';   -- reuses that plan: millions of lookups, slow
-- 1001  1   45000
-- 1005  3  250000
-- 1006  3   60000
```

**Diagnose:** compare the plan's compiled parameter value (**Parameter Compiled Value** vs **Parameter Runtime Value** in the actual plan's properties), or look at Query Store for a query with several plans and very different durations.

**Fixes**

| Fix | Notes |
| --- | --- |
| `OPTION (RECOMPILE)` on the statement | Fresh plan each run; CPU cost per call |
| `OPTION (OPTIMIZE FOR (@Status = 'Pending'))` | Plan for the most important value |
| `OPTION (OPTIMIZE FOR UNKNOWN)` | Plan for average density |
| Query Store plan forcing | Pin the good plan without code changes |
| Better index (e.g. covering) | Makes one plan good for all values |
| Parameter Sensitive Plan (PSP) optimization | SQL Server 2022, compat 160: multiple cached plans per query for different value ranges |
| `sp_recompile 'dbo.usp_ClaimsByStatus'` | Emergency: forces a new plan at the next run (may sniff a bad value again) |

See the **Stored Procedures** page for more detail.

**Not sniffing:** local variables (`DECLARE @s ... = @Status; WHERE Status = @s`) are not sniffed; the optimizer uses average density, like `OPTIMIZE FOR UNKNOWN`. This also explains "the query is fast with a literal in SSMS but slow in the procedure".

## 8. Query Store

**Query Store** (SQL Server 2016+) is a flight recorder inside each database: it captures queries, their plans and runtime statistics over time, and survives restarts. It is **ON by default for new databases in SQL Server 2022**.

```sql
ALTER DATABASE TechNotesDb SET QUERY_STORE = ON;
ALTER DATABASE TechNotesDb SET QUERY_STORE (OPERATION_MODE = READ_WRITE);
```

**What you can do**

- **Find regressed queries:** SSMS > database > Query Store > "Regressed Queries", "Top Resource Consuming Queries".
- **See plan history:** which plans a query has used and how each performed.
- **Force a plan:** pin a known good plan after a regression.

```sql
-- Top queries by average duration
SELECT TOP (10)
       q.query_id, p.plan_id,
       qt.query_sql_text,
       rs.count_executions,
       rs.avg_duration / 1000.0 AS avg_duration_ms,
       rs.avg_logical_io_reads
FROM sys.query_store_query q
JOIN sys.query_store_query_text qt   ON qt.query_text_id = q.query_text_id
JOIN sys.query_store_plan p          ON p.query_id      = q.query_id
JOIN sys.query_store_runtime_stats rs ON rs.plan_id     = p.plan_id
ORDER BY rs.avg_duration DESC;

-- Force / unforce a plan
EXEC sys.sp_query_store_force_plan   @query_id = 42, @plan_id = 7;
EXEC sys.sp_query_store_unforce_plan @query_id = 42, @plan_id = 7;
```

Related features: **Automatic tuning** (`FORCE_LAST_GOOD_PLAN`, 2017+) automatically forces the previous plan when a regression is detected; **Query Store hints** (2022) let you attach hints such as `OPTION (RECOMPILE)` to a query without changing its code.

## 9. Set-Based Code vs RBAR and Cursors

SQL Server is built to process **sets**. Row-by-row processing (RBAR, "row by agonizing row") with cursors or WHILE loops runs one statement per row, with all its overhead: thousands of tiny seeks, log writes and lock calls instead of one efficient operation.

**Cursor version: approve all pending claims at 90%**

```sql
DECLARE @ClaimId INT, @Amount DECIMAL(12,2);

DECLARE cur CURSOR LOCAL FAST_FORWARD FOR
    SELECT ClaimId, Amount FROM dbo.Claims WHERE Status = 'Pending';

OPEN cur;
FETCH NEXT FROM cur INTO @ClaimId, @Amount;
WHILE @@FETCH_STATUS = 0
BEGIN
    UPDATE dbo.Claims
    SET Status = 'Approved', ApprovedAmount = @Amount * 0.9
    WHERE ClaimId = @ClaimId;

    FETCH NEXT FROM cur INTO @ClaimId, @Amount;
END;
CLOSE cur;
DEALLOCATE cur;
```

**Set-based version: one statement**

```sql
UPDATE dbo.Claims
SET Status = 'Approved', ApprovedAmount = Amount * 0.9
WHERE Status = 'Pending';
-- (2 rows affected)
-- 1002 -> 108000.00, 1007 -> 13500.00
```

(Either version changes the sample data; rerun the seed script to reset.)

**Common RBAR replacements**

| Row-by-row task | Set-based tool |
| --- | --- |
| Running total per row | `SUM(...) OVER (ORDER BY ...)` |
| Previous/next row value | `LAG` / `LEAD` |
| Numbering rows, top N per group | `ROW_NUMBER()` with `PARTITION BY` |
| Insert-or-update per row | One `UPDATE ... FROM` + one `INSERT ... WHERE NOT EXISTS` (or `MERGE`, carefully) |
| Walk a hierarchy | Recursive CTE |
| Process a list passed in | Table-valued parameter + join |
| Scalar UDF called per row | Inline expression or inline TVF + `CROSS APPLY` |

Cursors are still acceptable for genuinely per-row administrative work (looping over databases to run maintenance, calling a procedure that only accepts one row). If you must use one, declare it `LOCAL FAST_FORWARD`.

For very large updates, process **in batches** (e.g. `UPDATE TOP (5000) ... WHERE ...` in a loop) to keep transactions and locks small; that is a loop over sets, not over rows.

## 10. SELECT * and Over-Fetching

Fetching more than you need costs at every layer.

- **Covering indexes stop working:** `SELECT *` needs every column, so a narrow index plus Key Lookup (or a full scan) is required instead of a single covering seek.
- **More I/O, memory and network:** wide rows mean more pages read, bigger memory grants for sorts and hashes, more data sent to the app.
- **Fragile code:** adding a column changes the result shape of views and `INSERT ... SELECT *`. Views created with `SELECT *` do not even pick up new columns until refreshed (`sp_refreshview`).
- **Over-fetching rows:** loading all claims into the application and filtering in C# (`ToList()` before `Where` in EF Core) moves work out of the database and over the network.

```sql
-- Over-fetching
SELECT * FROM dbo.Claims;

-- Ask for what the screen needs
SELECT ClaimId, ClaimDate, Amount, Status
FROM dbo.Claims
WHERE PolicyId = 1
ORDER BY ClaimDate DESC
OFFSET 0 ROWS FETCH NEXT 20 ROWS ONLY;          -- paging
-- 1002  2025-09-02  120000  Pending
-- 1001  2025-05-10   45000  Settled
```

`SELECT *` is fine inside `EXISTS (SELECT * ...)` (columns are ignored) and for quick ad-hoc exploration.

## 11. Useful DMVs for Finding Slow Queries

**Top cached queries by total CPU** (statistics since the plan was cached; reset on restart or when the plan leaves the cache):

```sql
SELECT TOP (10)
       qs.execution_count,
       qs.total_worker_time  / 1000            AS total_cpu_ms,
       qs.total_worker_time  / qs.execution_count / 1000 AS avg_cpu_ms,
       qs.total_elapsed_time / qs.execution_count / 1000 AS avg_elapsed_ms,
       qs.total_logical_reads / qs.execution_count       AS avg_logical_reads,
       SUBSTRING(st.text, (qs.statement_start_offset / 2) + 1,
           ((CASE qs.statement_end_offset WHEN -1 THEN DATALENGTH(st.text)
                  ELSE qs.statement_end_offset END - qs.statement_start_offset) / 2) + 1) AS statement_text,
       qp.query_plan
FROM sys.dm_exec_query_stats qs
CROSS APPLY sys.dm_exec_sql_text(qs.sql_handle)     st
CROSS APPLY sys.dm_exec_query_plan(qs.plan_handle)  qp
ORDER BY qs.total_worker_time DESC;       -- or total_logical_reads, total_elapsed_time
```

**What is running right now, and what is it waiting on?**

```sql
SELECT r.session_id, r.status, r.wait_type, r.wait_time, r.blocking_session_id,
       r.cpu_time, r.logical_reads, st.text
FROM sys.dm_exec_requests r
CROSS APPLY sys.dm_exec_sql_text(r.sql_handle) st
WHERE r.session_id <> @@SPID;
```

| DMV / view | Use |
| --- | --- |
| `sys.dm_exec_query_stats` | Aggregated stats per cached statement |
| `sys.dm_exec_procedure_stats` | Same, per stored procedure |
| `sys.dm_exec_sql_text(handle)` | Text of a query |
| `sys.dm_exec_query_plan(handle)` | Cached plan XML |
| `sys.dm_exec_requests` / `sys.dm_exec_sessions` | Currently running requests and sessions, blocking |
| `sys.dm_os_wait_stats` | Server-wide waits since restart: what the server spends time waiting on |
| `sys.dm_db_index_usage_stats` | Which indexes are used or just maintained |
| `sys.dm_db_missing_index_details` (+ groups, group_stats) | Missing-index hints (treat with caution) |
| `sys.dm_db_stats_properties` | Statistics age and modification counts |
| Query Store views (`sys.query_store_*`) | History that survives restarts |

## 12. Step-by-Step Tuning Checklist

1. **Measure first.** Get a baseline: `SET STATISTICS IO, TIME ON`, the actual plan, and the duration from the app's point of view. Confirm the problem is the query and not blocking, network or the app (check `wait_type` and `blocking_session_id`).
2. **Find the expensive part.** In the actual plan, look for the operators with the most rows, the thickest arrows, and the largest **estimated vs actual** gap.
3. **Check the estimates.** If estimates are wrong, find out why: stale statistics, non-SARGable predicates, implicit conversions, table variables, multi-statement TVFs, parameter sniffing, overly complex queries.
4. **Make predicates SARGable.** Remove functions and conversions from columns; match data types.
5. **Fix the indexing.** Add or adjust an index for the key predicates (equality columns first, then range), and INCLUDE columns to remove key lookups. Check existing indexes before adding new ones.
6. **Return less.** Only needed columns and rows; page large results.
7. **Simplify.** Replace cursors and scalar UDFs with set-based code; split a huge query into steps with temp tables; remove unnecessary `DISTINCT`, `ORDER BY` and joins.
8. **Handle parameter sensitivity.** `OPTION (RECOMPILE)`, `OPTIMIZE FOR`, Query Store forcing.
9. **Re-measure** with the same parameters and compare logical reads, CPU and duration. Keep the change only if it helps; check that writes did not get noticeably slower.
10. **Monitor** with Query Store so you notice regressions later.

## 13. Common Anti-Patterns

| Anti-pattern | Why it hurts | Fix |
| --- | --- | --- |
| Function on an indexed column in WHERE | Prevents index seeks | Rewrite as a range or move logic to the other side |
| Implicit conversion (`NVARCHAR` param vs `VARCHAR` column) | Scan or poor seek, bad estimates | Match parameter types to column types |
| Leading wildcard `LIKE '%x'` | Cannot seek | Full-Text Search, or reconsider the requirement |
| `SELECT *` | Breaks covering indexes, more I/O and network | List the columns |
| Cursors / WHILE loops per row | One statement per row | Set-based SQL, window functions |
| Scalar UDFs on many rows (pre-2019 or not inlineable) | Per-row execution, serial plan | Inline TVF, inline expression, check `is_inlineable` |
| `OR` across different columns | One index cannot serve both | `UNION` / `UNION ALL` of SARGable queries |
| Catch-all `WHERE (@p IS NULL OR Col = @p)` | One plan for all combinations | `OPTION (RECOMPILE)` or dynamic SQL with `sp_executesql` |
| Missing indexes on foreign keys | Slow joins and parent deletes | Index FK columns used in joins |
| Too many indexes | Slow writes, wasted memory | Drop unused and duplicate indexes |
| Large table variables (pre-2019) | 1-row estimate, bad joins | Temp table, or SQL Server 2019+ deferred compilation |
| `NOLOCK` everywhere to "go faster" | Dirty, missing or duplicated rows | Fix the blocking cause; consider `READ_COMMITTED_SNAPSHOT` |
| `DISTINCT` to hide duplicate rows from a bad join | Extra sort/hash, wrong logic | Fix the join |
| Huge single transactions / updates | Long locks, log growth | Batch the work |
| `ORDER BY` that nobody needs | Expensive Sort | Sort only when required, or index for it |
| Stale statistics after big loads | Wrong estimates, bad plans | `UPDATE STATISTICS` after loads |

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The optimizer is cost-based and relies on statistics; wrong estimates cause most bad plans.
- Use the **actual** plan and compare estimated vs actual rows.
- Read plans right to left; cost percentages are estimates.
- Logical reads are the most reliable measure of query work.
- Keep predicates SARGable: bare columns, matching data types, no leading wildcards.
- Key lookups are fixed with covering indexes (INCLUDE).
- Parameter sniffing is normal; it is only a problem with skewed data. Fix with RECOMPILE, OPTIMIZE FOR, Query Store or PSP (2022).
- Query Store (2016+, default ON in 2022) records plan history and lets you force plans.
- Prefer set-based code to cursors; avoid `SELECT *` and over-fetching.
- Always measure before and after a change.

**Cheat sheet**

```sql
SET STATISTICS IO, TIME ON;          -- reads and CPU/elapsed per statement
SET STATISTICS XML ON;               -- actual plan as XML
SET SHOWPLAN_XML ON;                 -- estimated plan only (query not run)

UPDATE STATISTICS dbo.Claims WITH FULLSCAN;
DBCC SHOW_STATISTICS ('dbo.Claims', 'IX_Claims_PolicyId');

SELECT ... OPTION (RECOMPILE);
SELECT ... OPTION (OPTIMIZE FOR (@Status = 'Pending'));
SELECT ... OPTION (OPTIMIZE FOR UNKNOWN);
EXEC sp_recompile 'dbo.usp_ClaimsByStatus';

ALTER DATABASE TechNotesDb SET QUERY_STORE = ON;
EXEC sys.sp_query_store_force_plan @query_id = 42, @plan_id = 7;

SELECT TOP (10) * FROM sys.dm_exec_query_stats ORDER BY total_worker_time DESC;
SELECT * FROM sys.dm_exec_requests WHERE session_id <> @@SPID;

-- SARGable date range
WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01'
```

**Checklist**

- [ ] Capture an actual plan and compare estimated vs actual rows
- [ ] Explain Seek, Scan, Key Lookup, Nested Loops, Hash Match, Merge Join and Sort
- [ ] Use SET STATISTICS IO/TIME and explain logical reads
- [ ] Rewrite non-SARGable predicates, including an implicit conversion
- [ ] Check statistics age and update them
- [ ] Reproduce parameter sniffing and fix it two ways
- [ ] Enable Query Store and find the top resource-consuming queries
- [ ] Replace a cursor with a single set-based statement
- [ ] Find the top CPU queries with sys.dm_exec_query_stats
- [ ] Walk through the tuning checklist on a slow query

**Interview questions (short answers)**

1. **Estimated vs actual execution plan?** The estimated plan is produced without running the query; the actual plan runs it and adds actual row counts and runtime information.
2. **How do you read an execution plan?** Right to left, top to bottom, following data flow; focus on high-cost operators, thick arrows and estimate vs actual differences.
3. **Index Seek vs Index Scan?** A seek navigates the B-tree to specific rows; a scan reads all leaf pages.
4. **What is a Key Lookup and how do you remove it?** A per-row fetch of missing columns from the clustered index; remove it with a covering index using INCLUDE.
5. **Nested Loops vs Hash Match vs Merge Join?** Nested loops for small outer inputs with an indexed inner side; hash for large unsorted inputs; merge for large inputs sorted on the join key.
6. **What are logical reads?** Pages read from the buffer pool; the main measure of how much work a query does.
7. **What does SARGable mean?** A predicate that allows an index seek because the column is not wrapped in a function or conversion.
8. **Why is an implicit conversion bad?** It can convert the column side, preventing efficient seeks and distorting estimates.
9. **What are statistics?** Histograms and density data about column values that the optimizer uses to estimate row counts.
10. **What is parameter sniffing?** Compiling a plan using the first call's parameter values and reusing it for others, which can be poor for skewed data.
11. **What is Query Store?** A per-database recorder of queries, plans and runtime stats (2016+) used to find regressions and force good plans.
12. **Why avoid cursors?** They process one row at a time with high overhead; set-based statements do the same work in one efficient operation.
13. **Why avoid SELECT *?** It reads and sends unneeded columns, prevents covering indexes and breaks when the table changes.
14. **First steps when a query is slow?** Measure (actual plan, STATISTICS IO/TIME), check for blocking and waits, compare estimates to actuals, then fix SARGability, indexes and statistics.
15. **Which DMV shows the most expensive cached queries?** sys.dm_exec_query_stats, joined to sys.dm_exec_sql_text and sys.dm_exec_query_plan.
