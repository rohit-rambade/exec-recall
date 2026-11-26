# CTEs & Recursive Queries

Common Table Expressions (`WITH ... AS`) give a subquery a name so a query reads top to bottom. This page covers syntax, multiple CTEs, how CTEs compare with derived tables, temp tables and views, updating and de-duplicating through a CTE, and recursive CTEs for hierarchies and series. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. WITH Syntax

A CTE is a named, temporary result set that exists only for the **single statement** that follows it.

```sql
WITH DeptStats AS (                       -- name
    SELECT DeptId,
           COUNT(*)    AS Headcount,
           AVG(Salary) AS AvgSalary
    FROM Employees
    WHERE DeptId IS NOT NULL
    GROUP BY DeptId
)
SELECT d.Name, s.Headcount, s.AvgSalary   -- the one statement that can use it
FROM DeptStats s
JOIN Departments d ON d.DeptId = s.DeptId
ORDER BY s.AvgSalary DESC;
```

```text
Name     Headcount  AvgSalary
-------  ---------  -------------
IT       3          105000.000000
Finance  2          82000.000000
HR       1          60000.000000
Claims   2          51500.000000
```

**Optional column list**

```sql
WITH DeptStats (DeptId, Headcount, AvgSalary) AS (
    SELECT DeptId, COUNT(*), AVG(Salary)          -- names come from the list above
    FROM Employees
    GROUP BY DeptId
)
SELECT * FROM DeptStats;
```

Every column must have a name, either from an alias inside or from the column list (otherwise *"No column name was specified for column 2 of 'DeptStats'"*).

**The semicolon rule**

`WITH` is also used for table hints and other clauses, so the statement **before** a CTE must end with `;`. That is why you often see `;WITH` in old code:

```sql
DECLARE @MinSalary DECIMAL(10,2) = 80000      -- no semicolon here
WITH HighEarners AS (SELECT Name FROM Employees WHERE Salary >= @MinSalary)
SELECT * FROM HighEarners;
-- Msg 319: Incorrect syntax near the keyword 'with'. If this statement is a common table
-- expression ... the previous statement must be terminated with a semicolon.
```

Terminate every statement with `;` and you never hit this.

**What can follow a CTE:** exactly one `SELECT`, `INSERT`, `UPDATE`, `DELETE` or `MERGE`. A CTE can also be the body of a view (`CREATE VIEW v AS WITH ... SELECT ...`). It cannot be followed by `IF`, `PRINT`, or a second statement.

## 2. Multiple and Chained CTEs

Separate CTEs with commas (only one `WITH`). A later CTE can reference any earlier one, which lets you build a query step by step.

```sql
WITH DeptAvg AS (                                   -- step 1
    SELECT DeptId, AVG(Salary) AS AvgSalary
    FROM Employees
    GROUP BY DeptId
),
AboveAvg AS (                                       -- step 2 uses step 1
    SELECT e.EmpId, e.Name, e.DeptId, e.Salary, a.AvgSalary
    FROM Employees e
    JOIN DeptAvg a ON a.DeptId = e.DeptId
    WHERE e.Salary > a.AvgSalary
)
SELECT ab.Name, d.Name AS Dept, ab.Salary, ab.AvgSalary   -- final statement
FROM AboveAvg ab
JOIN Departments d ON d.DeptId = ab.DeptId
ORDER BY ab.EmpId;
-- Anita  IT      150000.00  105000.000000
-- Kabir  Claims   55000.00   51500.000000
```

**Referencing the same CTE twice**

```sql
-- Hospitals whose total claims are above the average hospital total
WITH HospTotals AS (
    SELECT HospitalId, SUM(Amount) AS Total
    FROM Claims
    GROUP BY HospitalId                  -- 1: 145000, 2: 150000, 3: 310000
)
SELECT h.Name, t.Total
FROM HospTotals t
JOIN Hospitals h ON h.HospitalId = t.HospitalId
WHERE t.Total > (SELECT AVG(Total) FROM HospTotals)     -- avg = 201666.67
ORDER BY t.Total DESC;
-- Apollo Plus 310000.00
```

A derived table would have to be written out twice here; a CTE is written once. Note: SQL Server **does not materialize** a CTE. Each reference is expanded inline and may be executed again. If a CTE is expensive and used many times, put the result in a temp table instead.

**Scope rules**

- A CTE is visible only in the statement immediately following the `WITH`.
- CTE names must be unique within one `WITH`; a CTE can shadow a table name (confusing, avoid it).
- CTEs cannot reference CTEs defined **later** in the list (except a recursive CTE referencing itself).
- `ORDER BY` is not allowed inside a CTE unless `TOP`/`OFFSET` is used; sort in the final statement.
- No `INTO`, `OPTION` or `FOR BROWSE` inside the CTE; `OPTION` goes at the end of the whole statement.

## 3. CTE vs Derived Table vs Temp Table vs View

```sql
-- Derived table
SELECT t.DeptId, t.Total FROM (SELECT DeptId, SUM(Salary) AS Total FROM Employees GROUP BY DeptId) AS t;

-- CTE: same thing, named at the top
WITH t AS (SELECT DeptId, SUM(Salary) AS Total FROM Employees GROUP BY DeptId)
SELECT DeptId, Total FROM t;

-- Temp table: stored in tempdb, usable by later statements in the session
SELECT DeptId, SUM(Salary) AS Total INTO #DeptTotals FROM Employees GROUP BY DeptId;
CREATE INDEX IX_DeptTotals ON #DeptTotals (DeptId);
SELECT * FROM #DeptTotals;
DROP TABLE #DeptTotals;

-- View: saved definition in the database, usable by anyone with permission
-- CREATE VIEW dbo.vw_DeptTotals AS SELECT DeptId, SUM(Salary) AS Total FROM dbo.Employees GROUP BY DeptId;
```

| | Derived table | CTE | Temp table (`#t`) | Table variable (`@t`) | View |
| --- | --- | --- | --- | --- | --- |
| Lifetime | One query | One statement | Session / until dropped | Batch | Permanent object |
| Stored data | No | No | Yes, in tempdb | Yes, in tempdb | No (unless indexed view) |
| Reuse within the statement | Must repeat | Reference by name | Yes | Yes | Yes |
| Reuse across statements | No | No | Yes | Yes (same batch) | Yes |
| Statistics / indexes | No | No | Yes / yes | Limited / via constraints | Via base tables |
| Recursion | No | **Yes** | No | No | Yes (a view can contain a recursive CTE) |
| Readability | Nested, inside-out | Top to bottom | Step by step | Step by step | Hides complexity |
| Best for | Small one-off subquery | Readable multi-step queries, recursion | Large intermediate results reused many times | Small row sets, TVPs | Shared, reusable logic and security |

**Performance:** a CTE and the equivalent derived table produce the **same execution plan**. A CTE is about readability, not speed. When the optimizer struggles with a long CTE chain (bad estimates), splitting it into temp tables often helps because temp tables have statistics.

## 4. Modifying Data Through a CTE

If a CTE selects from a **single base table** (no aggregates, `DISTINCT`, `GROUP BY` and so on), you can `UPDATE` or `DELETE` through it; the change goes to the underlying table. The rules are the same as for updatable views.

```sql
BEGIN TRAN;

WITH ITStaff AS (
    SELECT EmpId, Name, Salary
    FROM Employees
    WHERE DeptId = 1
)
UPDATE ITStaff
SET Salary = Salary * 1.05;          -- (3 rows affected): Anita, Rohit, Amit

ROLLBACK;                             -- keep the sample data unchanged
```

### De-duplicate with ROW_NUMBER (the classic interview task)

Number the rows within each group of duplicates, keep number 1, delete the rest.

```sql
-- Throwaway staging table with duplicates
CREATE TABLE #StagingPatients (
    RowId    INT IDENTITY(1,1) PRIMARY KEY,
    Name     VARCHAR(50),
    City     VARCHAR(50),
    LoadedAt DATETIME2
);
INSERT INTO #StagingPatients (Name, City, LoadedAt) VALUES
('Ravi Kumar',  'Pune',   '2025-01-01'),   -- RowId 1
('Ravi Kumar',  'Pune',   '2025-01-03'),   -- RowId 2  (latest Ravi)
('Sunita Shah', 'Mumbai', '2025-01-02'),   -- RowId 3
('Kavya Nair',  'Pune',   '2025-01-02'),   -- RowId 4
('Kavya Nair',  'Pune',   '2025-01-05'),   -- RowId 5  (latest Kavya)
('Kavya Nair',  'Pune',   '2025-01-04');   -- RowId 6

-- 1) Look before you delete
WITH Ranked AS (
    SELECT RowId, Name, City, LoadedAt,
           ROW_NUMBER() OVER (PARTITION BY Name, City     -- what makes a duplicate
                              ORDER BY LoadedAt DESC) AS rn  -- which one to keep
    FROM #StagingPatients
)
SELECT * FROM Ranked ORDER BY Name, rn;
```

```text
RowId  Name         City    LoadedAt    rn
-----  -----------  ------  ----------  --
5      Kavya Nair   Pune    2025-01-05  1
6      Kavya Nair   Pune    2025-01-04  2
4      Kavya Nair   Pune    2025-01-02  3
2      Ravi Kumar   Pune    2025-01-03  1
1      Ravi Kumar   Pune    2025-01-01  2
3      Sunita Shah  Mumbai  2025-01-02  1
```

```sql
-- 2) Delete everything except rn = 1
WITH Ranked AS (
    SELECT ROW_NUMBER() OVER (PARTITION BY Name, City ORDER BY LoadedAt DESC) AS rn
    FROM #StagingPatients
)
DELETE FROM Ranked
WHERE rn > 1;                         -- (3 rows affected): RowIds 1, 4, 6

SELECT RowId, Name FROM #StagingPatients ORDER BY RowId;
-- 2 Ravi Kumar | 3 Sunita Shah | 5 Kavya Nair

DROP TABLE #StagingPatients;
```

Why it works: the CTE is a "view" over one table, so deleting a CTE row deletes the base row. The `PARTITION BY` columns define duplicates; the `ORDER BY` decides the survivor (latest, lowest id, most complete...). Always include a unique tie-breaker in the `ORDER BY` if two duplicates could have the same `LoadedAt`.

## 5. Recursive CTE Anatomy

A recursive CTE references **itself**. It has two parts joined by `UNION ALL`:

```sql
WITH Cte AS (
    -- 1. Anchor member: runs once, produces the starting rows
    SELECT ...
    FROM ...
    WHERE <start condition>

    UNION ALL

    -- 2. Recursive member: joins the table to the PREVIOUS iteration's rows
    SELECT ...
    FROM ... JOIN Cte ON <parent/child condition>
)
SELECT * FROM Cte;
```

**How SQL Server runs it**

```mermaid
flowchart TD
    A[Run anchor member] --> B[Rows of iteration 0]
    B --> C[Run recursive member using ONLY the previous iteration's rows]
    C --> D{Any new rows?}
    D -- yes --> E[Add to result, they become the input of the next iteration]
    E --> C
    D -- no --> F[Stop and return UNION ALL of all iterations]
```

**Rules**

- At least one anchor member and one recursive member; anchors must come first. Anchors can be combined with `UNION`, `UNION ALL`, `INTERSECT` or `EXCEPT`, but the last anchor and the recursive member must be joined with **`UNION ALL`**.
- Column count and **data types must match exactly** between anchor and recursive member (including length; see mistakes).
- The recursive member references the CTE **exactly once**, in its `FROM`.
- Not allowed in the recursive member: `DISTINCT`, `GROUP BY`, `HAVING`, scalar aggregates, `TOP`, `PIVOT`, `LEFT`/`RIGHT`/`FULL` outer joins (INNER JOIN only), and subqueries that reference the CTE.
- Recursion stops when an iteration returns no rows, or fails when it passes `MAXRECURSION` (default 100).

## 6. Org Chart with Levels and Path

The `Employees.ManagerId` column forms a tree with Anita at the top.

```sql
WITH Org AS (
    -- Anchor: the root(s) of the tree
    SELECT EmpId, Name, ManagerId,
           1                           AS Lvl,
           CAST(Name AS VARCHAR(500))  AS Path
    FROM Employees
    WHERE ManagerId IS NULL

    UNION ALL

    -- Recursive: employees whose manager is in the previous level
    SELECT e.EmpId, e.Name, e.ManagerId,
           o.Lvl + 1,
           CAST(o.Path + ' > ' + e.Name AS VARCHAR(500))
    FROM Employees e
    JOIN Org o ON e.ManagerId = o.EmpId
)
SELECT REPLICATE('    ', Lvl - 1) + Name AS OrgChart, Lvl, Path
FROM Org
ORDER BY Path;
```

```text
OrgChart        Lvl  Path
--------------  ---  ---------------------
Anita           1    Anita
    Kabir       2    Anita > Kabir
        Meera   3    Anita > Kabir > Meera
    Neha        2    Anita > Neha
        Pooja   3    Anita > Neha > Pooja
    Priya       2    Anita > Priya
    Rohit       2    Anita > Rohit
        Amit    3    Anita > Rohit > Amit
    Sahil       2    Anita > Sahil
```

**Iterations**

| Iteration | Input rows | New rows |
| --- | --- | --- |
| 0 (anchor) | - | Anita |
| 1 | Anita | Rohit, Priya, Neha, Kabir, Sahil |
| 2 | those 5 | Amit (under Rohit), Pooja (under Neha), Meera (under Kabir) |
| 3 | Amit, Pooja, Meera | none, so recursion stops |

9 rows, 3 levels. Sorting by a name path works for display; for a stable sort when names can repeat, build the path from zero-padded IDs instead, e.g. `CAST(RIGHT('0000' + CAST(EmpId AS VARCHAR(10)), 4) AS VARCHAR(500))`. SQL Server also has the `hierarchyid` data type for storing tree paths natively.

**Subtree of one manager (everyone under Rohit)**

Change only the anchor:

```sql
WITH Team AS (
    SELECT EmpId, Name, 0 AS Depth FROM Employees WHERE EmpId = 2      -- Rohit
    UNION ALL
    SELECT e.EmpId, e.Name, t.Depth + 1
    FROM Employees e JOIN Team t ON e.ManagerId = t.EmpId
)
SELECT * FROM Team;
-- 2 Rohit 0 | 3 Amit 1
```

**Walking up: the management chain of Meera**

Reverse the join: the recursive member finds the **manager** of the previous row.

```sql
WITH Chain AS (
    SELECT EmpId, Name, ManagerId, 0 AS StepsUp
    FROM Employees WHERE EmpId = 7                                     -- Meera
    UNION ALL
    SELECT m.EmpId, m.Name, m.ManagerId, c.StepsUp + 1
    FROM Employees m
    JOIN Chain c ON m.EmpId = c.ManagerId
)
SELECT Name, StepsUp FROM Chain ORDER BY StepsUp;
-- Meera 0 | Kabir 1 | Anita 2
```

**Total (direct + indirect) reports and team salary per manager**

Anchor every employee as the root of their own subtree, then expand.

```sql
WITH Tree AS (
    SELECT EmpId AS RootId, EmpId, Salary
    FROM Employees
    UNION ALL
    SELECT t.RootId, e.EmpId, e.Salary
    FROM Employees e
    JOIN Tree t ON e.ManagerId = t.EmpId
)
SELECT r.Name, COUNT(*) AS TotalReports, SUM(t.Salary) AS TeamSalary
FROM Tree t
JOIN Employees r ON r.EmpId = t.RootId
WHERE t.EmpId <> t.RootId                 -- exclude the manager themself
GROUP BY r.EmpId, r.Name
ORDER BY TotalReports DESC, r.EmpId;
```

```text
Name   TotalReports  TeamSalary
-----  ------------  ----------
Anita  8             532000.00
Rohit  1             75000.00
Neha   1             82000.00
Kabir  1             48000.00
```

`GROUP BY` is not allowed inside the recursive member, but it is fine in the outer query.

## 7. Generating Number and Date Series

A recursive CTE with no table can generate rows.

**Numbers 1 to 10**

```sql
WITH Numbers AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM Numbers WHERE n < 10      -- the WHERE is the stop condition
)
SELECT n FROM Numbers;
-- 1, 2, 3, ..., 10
```

**Every month of 2025 with its claim totals (including empty months)**

```sql
WITH Months AS (
    SELECT CAST('2025-01-01' AS DATE) AS MonthStart
    UNION ALL
    SELECT DATEADD(month, 1, MonthStart)
    FROM Months
    WHERE MonthStart < '2025-12-01'
)
SELECT CONVERT(CHAR(7), m.MonthStart, 120)  AS Mon,
       COUNT(c.ClaimId)                    AS Claims,
       ISNULL(SUM(c.Amount), 0)            AS Total
FROM Months m
LEFT JOIN Claims c
       ON c.ClaimDate >= m.MonthStart
      AND c.ClaimDate <  DATEADD(month, 1, m.MonthStart)   -- half-open month range
GROUP BY m.MonthStart
ORDER BY m.MonthStart;
```

```text
Mon      Claims  Total
-------  ------  ---------
2025-01  0       0.00
2025-02  0       0.00
2025-03  0       0.00
2025-04  0       0.00
2025-05  1       45000.00     (1001)
2025-06  0       0.00
2025-07  1       30000.00     (1003)
2025-08  0       0.00
2025-09  1       120000.00    (1002)
2025-10  0       0.00
2025-11  1       15000.00     (1007)
2025-12  1       85000.00     (1004)
```

12 rows, total 295,000 (all 2025 claims). Generating the calendar first and LEFT JOINing the facts is the standard way to show gaps.

**Alternatives for series**

- **`GENERATE_SERIES(start, stop [, step])`** in SQL Server 2022+ (database compatibility level 160): `SELECT value FROM GENERATE_SERIES(1, 10);`. Much faster than recursion for large ranges.
- A permanent **numbers (tally) table** or **calendar table**: best for production reporting.
- Cross-joined `VALUES` lists or `sys.all_objects` with `ROW_NUMBER()` for quick tallies in older versions.

Recursive CTEs process one row per iteration for series, so they are slow for big ranges (hundreds of thousands of rows). Fine for a few hundred dates.

## 8. MAXRECURSION

SQL Server stops a recursive CTE after **100** recursion levels by default, to protect against infinite loops.

```sql
WITH Numbers AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM Numbers WHERE n < 1000
)
SELECT n FROM Numbers;
-- Msg 530: The statement terminated. The maximum recursion 100 has been exhausted
-- before statement completion.
```

Raise or remove the limit with a query hint on the **outer** statement:

```sql
WITH Numbers AS (
    SELECT 1 AS n
    UNION ALL
    SELECT n + 1 FROM Numbers WHERE n < 1000
)
SELECT n FROM Numbers
OPTION (MAXRECURSION 1000);      -- 0 = no limit; maximum value 32767
```

| Setting | Meaning |
| --- | --- |
| (none) | Limit 100 |
| `OPTION (MAXRECURSION 500)` | Limit 500 |
| `OPTION (MAXRECURSION 0)` | Unlimited (use only with a guaranteed stop condition) |
| Max value | 32767 |

Notes:

- The limit counts **levels (iterations)**, not rows. The org chart above uses only 3 levels.
- You cannot put `OPTION` inside a view; put it on the query that selects from the view.
- Rows produced before the error are already sent to the client; the statement still fails (and a surrounding transaction can be rolled back).
- Keep a sensible limit in production as a safety net against bad data.

**Protecting against cycles**

If bad data creates a loop (A manages B, B manages A), recursion never ends. Besides `MAXRECURSION`, track the visited path and stop when an id repeats:

```sql
WITH Org AS (
    SELECT EmpId, ManagerId, CAST('/' + CAST(EmpId AS VARCHAR(10)) + '/' AS VARCHAR(1000)) AS IdPath
    FROM Employees WHERE ManagerId IS NULL
    UNION ALL
    SELECT e.EmpId, e.ManagerId, CAST(o.IdPath + CAST(e.EmpId AS VARCHAR(10)) + '/' AS VARCHAR(1000))
    FROM Employees e
    JOIN Org o ON e.ManagerId = o.EmpId
    WHERE o.IdPath NOT LIKE '%/' + CAST(e.EmpId AS VARCHAR(10)) + '/%'    -- not visited yet
)
SELECT * FROM Org;
-- IdPath values: /1/, /1/2/, /1/4/, ..., /1/2/3/, /1/5/9/, /1/6/7/
```

## 9. Common Mistakes

| Mistake | Symptom | Fix |
| --- | --- | --- |
| Previous statement not ended with `;` | Msg 319 near `WITH` | End every statement with `;` |
| Using a CTE in a second statement | *Invalid object name* | Re-declare it, or use a temp table |
| Anchor and recursive column types differ | Msg 240 *Types don't match between the anchor and the recursive part* | `CAST` both sides to the same type and length (e.g. `VARCHAR(500)`) |
| String path grows but anchor is `VARCHAR(5)` | Same Msg 240 or truncation | Cast the anchor to a wide type |
| Missing stop condition | Msg 530 after 100 levels | Add `WHERE n < x`, or fix the join direction |
| Joining the wrong way (`o.ManagerId = e.EmpId`) | Walks up instead of down, or loops | Child's parent column = previous row's key |
| `LEFT JOIN` / `GROUP BY` / `TOP` in recursive member | Compile error | Do it in the outer query |
| Expecting a CTE to cache results | Same work repeated per reference | Use a temp table for heavy reuse |
| `ORDER BY` inside a CTE | Msg 1033 | Sort in the final `SELECT` |
| Trusting row order of a recursive CTE | Order looks right, then changes | Always `ORDER BY` (level, path) |
| `MAXRECURSION 0` on dirty data | Runs forever | Cycle check + a finite limit |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A CTE is a named result set for **one** statement; it is not stored or cached.
- CTEs and derived tables compile to the same plan; CTEs win on readability and can be referenced multiple times.
- Separate multiple CTEs with commas; later ones can use earlier ones.
- The statement before `WITH` must end with `;`.
- You can `UPDATE`/`DELETE` through a CTE over one table; `ROW_NUMBER` + `DELETE WHERE rn > 1` removes duplicates.
- Recursive CTE = anchor `UNION ALL` recursive member that joins to the CTE; it stops when no new rows appear.
- Anchor and recursive column types must match exactly; `CAST` strings to a fixed wide length.
- Default `MAXRECURSION` is 100; set `OPTION (MAXRECURSION n)` on the outer query; 0 = unlimited, max 32767.
- Recursive members cannot use outer joins, `GROUP BY`, `DISTINCT`, `TOP` or aggregates.
- Use temp tables for large intermediate results reused several times; use `GENERATE_SERIES` (2022+) or a numbers table for big series.

**Cheat sheet**

```sql
-- Basic and chained CTEs
WITH A AS (SELECT ...),
     B AS (SELECT ... FROM A)
SELECT ... FROM B JOIN A ON ...;

-- Dedupe
WITH R AS (SELECT ROW_NUMBER() OVER (PARTITION BY Name, City ORDER BY LoadedAt DESC) AS rn
           FROM #StagingPatients)
DELETE FROM R WHERE rn > 1;

-- Recursive hierarchy (top-down)
WITH Org AS (
    SELECT EmpId, Name, 1 AS Lvl, CAST(Name AS VARCHAR(500)) AS Path
    FROM Employees WHERE ManagerId IS NULL
    UNION ALL
    SELECT e.EmpId, e.Name, o.Lvl + 1, CAST(o.Path + ' > ' + e.Name AS VARCHAR(500))
    FROM Employees e JOIN Org o ON e.ManagerId = o.EmpId
)
SELECT * FROM Org ORDER BY Path;

-- Bottom-up: JOIN Chain c ON m.EmpId = c.ManagerId

-- Series
WITH N AS (SELECT 1 AS n UNION ALL SELECT n + 1 FROM N WHERE n < 1000)
SELECT n FROM N OPTION (MAXRECURSION 1000);
SELECT value FROM GENERATE_SERIES(1, 1000);     -- 2022+
```

**Checklist**

- [ ] Write a CTE with a column list and explain the semicolon rule
- [ ] Chain two CTEs where the second uses the first
- [ ] Explain when a temp table beats a CTE
- [ ] Remove duplicates with `ROW_NUMBER()` and `DELETE` through a CTE
- [ ] Draw the anchor / recursive member flow and name the restrictions
- [ ] Build the org chart with level and path from `Employees`
- [ ] Walk up the manager chain from Meera to Anita
- [ ] Generate a month calendar and LEFT JOIN claims to show gaps
- [ ] Fix Msg 530 and Msg 240

**Interview questions (short answers)**

1. **What is a CTE?** A named temporary result set defined with `WITH` that exists only for the next statement.
2. **CTE vs derived table?** Same plan and performance; a CTE is defined up front, can be referenced several times and can be recursive.
3. **CTE vs temp table?** A CTE is not stored and lasts one statement; a temp table is stored in tempdb, has statistics and indexes, and can be reused across statements.
4. **Is a CTE materialized in SQL Server?** No. Each reference is expanded inline and may be re-executed.
5. **Why do people write `;WITH`?** The statement before a CTE must be terminated with a semicolon; the leading `;` guards against a missing one.
6. **How do you delete duplicate rows keeping one?** CTE with `ROW_NUMBER() OVER (PARTITION BY dup-columns ORDER BY keep-rule)`, then `DELETE FROM cte WHERE rn > 1`.
7. **What are the parts of a recursive CTE?** An anchor member that returns the starting rows and a recursive member that references the CTE, combined with UNION ALL.
8. **When does a recursive CTE stop?** When the recursive member returns no new rows, or when MAXRECURSION is exceeded (error).
9. **What is the default MAXRECURSION?** 100 levels; `OPTION (MAXRECURSION 0)` removes the limit; maximum is 32767.
10. **What is not allowed in the recursive member?** Outer joins, GROUP BY, HAVING, DISTINCT, TOP, scalar aggregates, PIVOT and subqueries referencing the CTE.
11. **Why do you get "Types don't match between the anchor and the recursive part"?** The columns differ in type or length, typically a growing string; CAST both to the same type.
12. **How do you get all subordinates of a manager?** Recursive CTE anchored on that manager, joining `Employees.ManagerId = Cte.EmpId`.
13. **How do you prevent infinite recursion from cyclic data?** Keep a visited path and stop when an id repeats, plus a finite MAXRECURSION.
14. **Can a view contain a CTE?** Yes, including a recursive one, but OPTION (MAXRECURSION) must be applied by the query that uses the view.
15. **How else can you generate a number series?** `GENERATE_SERIES` (2022+), a numbers/tally table, or ROW_NUMBER over a cross join.
