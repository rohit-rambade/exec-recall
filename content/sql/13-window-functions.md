# Window Functions

Calculations across a set of related rows **without collapsing them**: the OVER clause, ranking functions, aggregate windows for running totals and percentages, window frames, LAG/LEAD, FIRST_VALUE/LAST_VALUE, distribution functions, top N per group and the 2022 WINDOW clause. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. The OVER Clause

A window function computes a value for **each row** from a "window" of rows related to it. Unlike `GROUP BY`, every input row stays in the result.

```sql
function_name(args) OVER (
    [PARTITION BY col, ...]          -- split rows into independent groups
    [ORDER BY col [ASC|DESC], ...]   -- order inside each partition
    [ROWS | RANGE frame]             -- which rows around the current row count
)
```

```sql
SELECT Name, DeptId, Salary,
       COUNT(*)    OVER ()                    AS AllEmployees,   -- whole result is one window
       SUM(Salary) OVER ()                    AS CompanyTotal,
       AVG(Salary) OVER (PARTITION BY DeptId) AS DeptAvg         -- one window per department
FROM Employees
ORDER BY DeptId, EmpId;
```

```text
Name   DeptId  Salary     AllEmployees  CompanyTotal  DeptAvg
-----  ------  ---------  ------------  ------------  -------------
Sahil  NULL    40000.00   9             682000.00     40000.000000
Anita  1       150000.00  9             682000.00     105000.000000
Rohit  1       90000.00   9             682000.00     105000.000000
Amit   1       75000.00   9             682000.00     105000.000000
Priya  2       60000.00   9             682000.00     60000.000000
Neha   3       82000.00   9             682000.00     82000.000000
Pooja  3       82000.00   9             682000.00     82000.000000
Kabir  4       55000.00   9             682000.00     51500.000000
Meera  4       48000.00   9             682000.00     51500.000000
```

| Part | Does | If omitted |
| --- | --- | --- |
| `PARTITION BY` | Restarts the calculation for each group (NULLs form one partition) | Whole result set is one partition |
| `ORDER BY` | Defines row order inside the partition; required by ranking, LAG/LEAD | No order; aggregates use the whole partition |
| Frame (`ROWS`/`RANGE`) | Limits the rows used by aggregates and FIRST/LAST_VALUE | Default frame (see section 5) |

**Where window functions are allowed**

Only in the `SELECT` list and `ORDER BY`. They run **after** `WHERE`, `GROUP BY` and `HAVING`, so they see only rows that survived the filters.

```sql
SELECT Name FROM Employees WHERE ROW_NUMBER() OVER (ORDER BY Salary DESC) <= 3;
-- Msg 4108: Windowed functions can only appear in the SELECT or ORDER BY clauses.
```

To filter on a window result, compute it in a CTE or derived table first (section 8).

**Families of window functions**

| Family | Functions |
| --- | --- |
| Ranking | `ROW_NUMBER`, `RANK`, `DENSE_RANK`, `NTILE` |
| Aggregate | `SUM`, `AVG`, `COUNT`, `MIN`, `MAX`, `STDEV`, `VAR`... with `OVER` |
| Offset / value | `LAG`, `LEAD`, `FIRST_VALUE`, `LAST_VALUE` |
| Distribution | `PERCENT_RANK`, `CUME_DIST`, `PERCENTILE_CONT`, `PERCENTILE_DISC` |

## 2. ROW_NUMBER vs RANK vs DENSE_RANK vs NTILE

All four need `ORDER BY` inside `OVER`. They differ only in how they handle **ties**. Neha and Pooja both earn 82,000.

```sql
SELECT Name, Salary,
       ROW_NUMBER() OVER (ORDER BY Salary DESC, EmpId) AS RowNum,
       RANK()       OVER (ORDER BY Salary DESC)        AS Rnk,
       DENSE_RANK() OVER (ORDER BY Salary DESC)        AS DenseRnk,
       NTILE(4)     OVER (ORDER BY Salary DESC, EmpId) AS Quartile
FROM Employees
ORDER BY Salary DESC, EmpId;
```

```text
Name   Salary     RowNum  Rnk  DenseRnk  Quartile
-----  ---------  ------  ---  --------  --------
Anita  150000.00  1       1    1         1
Rohit  90000.00   2       2    2         1
Neha   82000.00   3       3    3         1
Pooja  82000.00   4       3    3         2
Amit   75000.00   5       5    4         2        <- RANK skips 4, DENSE_RANK does not
Priya  60000.00   6       6    5         3
Kabir  55000.00   7       7    6         3
Meera  48000.00   8       8    7         4
Sahil  40000.00   9       9    8         4
```

| Function | Ties get | Gaps after ties | Unique per partition | Typical use |
| --- | --- | --- | --- | --- |
| `ROW_NUMBER()` | Different numbers (arbitrary unless tie-broken) | n/a | Yes | Dedupe, paging, "pick exactly one" |
| `RANK()` | Same number | Yes (1, 2, 3, 3, **5**) | No | Competition ranking |
| `DENSE_RANK()` | Same number | No (1, 2, 3, 3, **4**) | No | "Nth highest distinct value" |
| `NTILE(n)` | May split ties across buckets | n/a | No | Quartiles, deciles, load splitting |

**Notes**

- `ROW_NUMBER` with ties is **non-deterministic**: without the `EmpId` tie-breaker, Neha and Pooja could swap between runs. Always add a unique column to the `ORDER BY` when you need a stable result.
- `NTILE(4)` with 9 rows makes groups of 3, 2, 2, 2: when rows do not divide evenly, the **first** groups get one extra row.
- **Nth highest salary** (classic interview question): `DENSE_RANK() = N`. The 3rd highest distinct salary is 82,000 (Neha and Pooja); the 4th is 75,000 (Amit).

```sql
WITH r AS (SELECT Name, Salary, DENSE_RANK() OVER (ORDER BY Salary DESC) AS dr FROM Employees)
SELECT Name, Salary FROM r WHERE dr = 3;     -- Neha 82000.00, Pooja 82000.00
```

**With PARTITION BY: ranking inside each department**

```sql
SELECT DeptId, Name, Salary,
       ROW_NUMBER() OVER (PARTITION BY DeptId ORDER BY Salary DESC, EmpId) AS RowInDept,
       RANK()       OVER (PARTITION BY DeptId ORDER BY Salary DESC)        AS RankInDept
FROM Employees
ORDER BY DeptId, RowInDept;
```

```text
DeptId  Name   Salary     RowInDept  RankInDept
------  -----  ---------  ---------  ----------
NULL    Sahil  40000.00   1          1
1       Anita  150000.00  1          1
1       Rohit  90000.00   2          2
1       Amit   75000.00   3          3
2       Priya  60000.00   1          1
3       Neha   82000.00   1          1
3       Pooja  82000.00   2          1
4       Kabir  55000.00   1          1
4       Meera  48000.00   2          2
```

**Paging:** `ROW_NUMBER()` was the classic paging tool; since SQL Server 2012 prefer `ORDER BY ... OFFSET 10 ROWS FETCH NEXT 10 ROWS ONLY`.

## 3. Aggregate Window Functions

Any aggregate becomes a window function with `OVER`. Typical uses: totals and averages next to detail rows, and percentages.

```sql
SELECT Name, DeptId, Salary,
       SUM(Salary) OVER (PARTITION BY DeptId) AS DeptTotal,
       CAST(100.0 * Salary / SUM(Salary) OVER (PARTITION BY DeptId) AS DECIMAL(5,2)) AS PctOfDept,
       CAST(100.0 * Salary / SUM(Salary) OVER ()                    AS DECIMAL(5,2)) AS PctOfCompany,
       Salary - AVG(Salary) OVER (PARTITION BY DeptId)              AS DiffFromDeptAvg
FROM Employees
ORDER BY DeptId, Salary DESC;
```

```text
Name   DeptId  Salary     DeptTotal  PctOfDept  PctOfCompany  DiffFromDeptAvg
-----  ------  ---------  ---------  ---------  ------------  ---------------
Sahil  NULL    40000.00   40000.00   100.00     5.87          0.000000
Anita  1       150000.00  315000.00  47.62      21.99         45000.000000
Rohit  1       90000.00   315000.00  28.57      13.20         -15000.000000
Amit   1       75000.00   315000.00  23.81      11.00         -30000.000000
Priya  2       60000.00   60000.00   100.00     8.80          0.000000
Neha   3       82000.00   164000.00  50.00      12.02         0.000000
Pooja  3       82000.00   164000.00  50.00      12.02         0.000000
Kabir  4       55000.00   103000.00  53.40      8.06          3500.000000
Meera  4       48000.00   103000.00  46.60      7.04          -3500.000000
```

`PctOfCompany` adds up to 100.00. Compare with the `GROUP BY` approach, which would need a join back to the detail rows.

**Running total of claims over time**

```sql
SELECT ClaimId, ClaimDate, Amount,
       SUM(Amount) OVER (ORDER BY ClaimDate, ClaimId
                         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS RunningTotal,
       SUM(Amount) OVER (PARTITION BY YEAR(ClaimDate)
                         ORDER BY ClaimDate, ClaimId
                         ROWS UNBOUNDED PRECEDING)                         AS YearToDate
FROM Claims
ORDER BY ClaimDate, ClaimId;
```

```text
ClaimId  ClaimDate   Amount     RunningTotal  YearToDate
-------  ----------  ---------  ------------  ----------
1005     2024-03-20  250000.00  250000.00     250000.00
1006     2024-08-11  60000.00   310000.00     310000.00
1001     2025-05-10  45000.00   355000.00     45000.00    <- YTD restarts in 2025
1003     2025-07-15  30000.00   385000.00     75000.00
1002     2025-09-02  120000.00  505000.00     195000.00
1007     2025-11-05  15000.00   520000.00     210000.00
1004     2025-12-01  85000.00   605000.00     295000.00
```

`ROWS UNBOUNDED PRECEDING` is shorthand for `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`.

**Combining with GROUP BY:** window functions run after grouping, so you can window over aggregates. Each year's share of all claims:

```sql
SELECT YEAR(ClaimDate) AS Yr,
       SUM(Amount) AS YearTotal,
       CAST(100.0 * SUM(Amount) / SUM(SUM(Amount)) OVER () AS DECIMAL(5,2)) AS PctOfAll
FROM Claims
GROUP BY YEAR(ClaimDate);
-- 2024  310000.00  51.24
-- 2025  295000.00  48.76
```

`SUM(SUM(Amount)) OVER ()` = window SUM of the grouped SUMs.

`COUNT(DISTINCT ...) OVER (...)` is **not supported**; a common workaround is `DENSE_RANK() OVER (PARTITION BY p ORDER BY x) + DENSE_RANK() OVER (PARTITION BY p ORDER BY x DESC) - 1` (works when `x` has no NULLs).

## 4. Window Frames: ROWS vs RANGE

A frame limits which rows of the partition an aggregate (or `FIRST_VALUE`/`LAST_VALUE`) uses, relative to the current row.

```sql
{ ROWS | RANGE } BETWEEN <start> AND <end>

<start>/<end>:  UNBOUNDED PRECEDING | n PRECEDING | CURRENT ROW | n FOLLOWING | UNBOUNDED FOLLOWING
```

| Frame | Meaning |
| --- | --- |
| `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` | Running total, physical rows |
| `ROWS BETWEEN 2 PRECEDING AND CURRENT ROW` | Current + 2 previous rows (3-row moving window) |
| `ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING` | Centred 3-row window |
| `ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING` | Running total backwards |
| `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` | Whole partition |
| `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` | Up to and including all **peers** (ties) of the current row |

**ROWS** counts physical rows. **RANGE** works on values of the `ORDER BY` column, so all rows with the same value (peers) are treated together. SQL Server supports `RANGE` only with `UNBOUNDED` and `CURRENT ROW` (no `RANGE 2 PRECEDING` or interval ranges).

**The difference shows up with ties** (Neha and Pooja, 82,000):

```sql
SELECT Name, Salary,
       SUM(Salary) OVER (ORDER BY Salary, EmpId
                         ROWS  BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS RunRows,
       SUM(Salary) OVER (ORDER BY Salary
                         RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS RunRange
FROM Employees
ORDER BY Salary, EmpId;
```

```text
Name   Salary     RunRows    RunRange
-----  ---------  ---------  ---------
Sahil  40000.00   40000.00   40000.00
Meera  48000.00   88000.00   88000.00
Kabir  55000.00   143000.00  143000.00
Priya  60000.00   203000.00  203000.00
Amit   75000.00   278000.00  278000.00
Neha   82000.00   360000.00  442000.00   <- RANGE includes Pooja (a peer)
Pooja  82000.00   442000.00  442000.00
Rohit  90000.00   532000.00  532000.00
Anita  150000.00  682000.00  682000.00
```

**The default frame trap:** if you write `ORDER BY` in `OVER` but no frame, SQL Server uses **`RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`**. So `SUM(Salary) OVER (ORDER BY Salary)` gives the `RunRange` column, not a row-by-row running total. Also, `RANGE` uses an on-disk worktable spool while `ROWS` can use a faster in-memory one. **Always specify `ROWS` for running totals.**

| You write | Frame used |
| --- | --- |
| `OVER ()` or `OVER (PARTITION BY x)` | Whole partition |
| `OVER (ORDER BY y)` | `RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW` |
| `OVER (ORDER BY y ROWS ...)` | Exactly what you wrote |

**Moving average: last three claims**

```sql
SELECT ClaimId, ClaimDate, Amount,
       AVG(Amount) OVER (ORDER BY ClaimDate, ClaimId
                         ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS MovingAvg3,
       COUNT(*)    OVER (ORDER BY ClaimDate, ClaimId
                         ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS RowsInFrame
FROM Claims
ORDER BY ClaimDate, ClaimId;
```

```text
ClaimId  ClaimDate   Amount     MovingAvg3     RowsInFrame
-------  ----------  ---------  -------------  -----------
1005     2024-03-20  250000.00  250000.000000  1
1006     2024-08-11  60000.00   155000.000000  2
1001     2025-05-10  45000.00   118333.333333  3
1003     2025-07-15  30000.00   45000.000000   3
1002     2025-09-02  120000.00  65000.000000   3
1007     2025-11-05  15000.00   55000.000000   3
1004     2025-12-01  85000.00   73333.333333   3
```

The first rows average over fewer than three values; filter on `RowsInFrame = 3` if partial windows should be hidden. Frames count **rows**, not days; for "last 90 days" logic with gaps, use a calendar table or a correlated subquery on dates.

## 5. LAG and LEAD

`LAG(col, offset, default)` reads a value from a **previous** row; `LEAD` from a **following** row, in the window's `ORDER BY`. Offset defaults to 1, default value to NULL. No frame is involved.

```sql
SELECT PolicyId, ClaimId, ClaimDate, Amount,
       LAG(Amount)  OVER (PARTITION BY PolicyId ORDER BY ClaimDate) AS PrevAmount,
       Amount - LAG(Amount) OVER (PARTITION BY PolicyId ORDER BY ClaimDate) AS Change,
       DATEDIFF(day,
                LAG(ClaimDate) OVER (PARTITION BY PolicyId ORDER BY ClaimDate),
                ClaimDate) AS DaysSincePrev,
       LEAD(ClaimId, 1, 0) OVER (PARTITION BY PolicyId ORDER BY ClaimDate) AS NextClaim
FROM Claims
ORDER BY PolicyId, ClaimDate;
```

```text
PolicyId  ClaimId  ClaimDate   Amount     PrevAmount  Change      DaysSincePrev  NextClaim
--------  -------  ----------  ---------  ----------  ----------  -------------  ---------
1         1001     2025-05-10  45000.00   NULL        NULL        NULL           1002
1         1002     2025-09-02  120000.00  45000.00    75000.00    115            0
2         1003     2025-07-15  30000.00   NULL        NULL        NULL           1004
2         1004     2025-12-01  85000.00   30000.00    55000.00    139            0
3         1005     2024-03-20  250000.00  NULL        NULL        NULL           1006
3         1006     2024-08-11  60000.00   250000.00   -190000.00  144            0
4         1007     2025-11-05  15000.00   NULL        NULL        NULL           0
```

**Typical uses:** change from previous period (month-over-month), gaps between events, detecting status changes (`WHERE Status <> LAG(Status) OVER (...)` via a CTE), "next appointment".

**Previous hire, company-wide**

```sql
SELECT Name, HireDate,
       LAG(Name) OVER (ORDER BY HireDate) AS HiredBefore
FROM Employees
ORDER BY HireDate;
-- Anita NULL | Rohit Anita | Neha Rohit | Priya Neha | Amit Priya | Pooja Amit
-- Kabir Pooja | Meera Kabir | Sahil Meera
```

SQL Server 2022+ adds `IGNORE NULLS` / `RESPECT NULLS` to `LAG`, `LEAD`, `FIRST_VALUE` and `LAST_VALUE`, e.g. `LAG(ApprovedAmount) IGNORE NULLS OVER (ORDER BY ClaimDate)` to carry the last known value forward.

## 6. FIRST_VALUE and LAST_VALUE (the Frame Gotcha)

`FIRST_VALUE(col)` returns the value from the first row of the **frame**; `LAST_VALUE(col)` from the last row of the frame. Because the default frame ends at the **current row**, `LAST_VALUE` usually returns the current row's own value.

```sql
SELECT DeptId, Name, Salary,
       FIRST_VALUE(Name) OVER (PARTITION BY DeptId ORDER BY Salary DESC, EmpId) AS TopEarner,
       LAST_VALUE(Name)  OVER (PARTITION BY DeptId ORDER BY Salary DESC, EmpId) AS LastWrong,
       LAST_VALUE(Name)  OVER (PARTITION BY DeptId ORDER BY Salary DESC, EmpId
                               ROWS BETWEEN UNBOUNDED PRECEDING
                                        AND UNBOUNDED FOLLOWING)                 AS LowestEarner
FROM Employees
WHERE DeptId IN (1, 4)
ORDER BY DeptId, Salary DESC;
```

```text
DeptId  Name   Salary     TopEarner  LastWrong  LowestEarner
------  -----  ---------  ---------  ---------  ------------
1       Anita  150000.00  Anita      Anita      Amit
1       Rohit  90000.00   Anita      Rohit      Amit
1       Amit   75000.00   Anita      Amit       Amit
4       Kabir  55000.00   Kabir      Kabir      Meera
4       Meera  48000.00   Kabir      Meera      Meera
```

**Fixes for LAST_VALUE**

- Specify the full frame: `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING`.
- Or flip the order and use `FIRST_VALUE`: `FIRST_VALUE(Name) OVER (PARTITION BY DeptId ORDER BY Salary ASC, EmpId)`. Simpler and usually faster.

`FIRST_VALUE` is safe with the default frame because the frame always starts at the partition's first row.

## 7. PERCENT_RANK, CUME_DIST and Percentiles

| Function | Formula | Range |
| --- | --- | --- |
| `PERCENT_RANK()` | (RANK - 1) / (rows in partition - 1) | 0 to 1 |
| `CUME_DIST()` | rows with value ≤ current (including peers) / rows in partition | > 0 to 1 |
| `PERCENTILE_CONT(p)` | Interpolated value at percentile p | Any value in between (returns `float`) |
| `PERCENTILE_DISC(p)` | First actual value whose CUME_DIST ≥ p | Existing value |

```sql
SELECT Name, Salary,
       CAST(PERCENT_RANK() OVER (ORDER BY Salary) AS DECIMAL(4,3)) AS PctRank,
       CAST(CUME_DIST()    OVER (ORDER BY Salary) AS DECIMAL(4,3)) AS CumeDist
FROM Employees
ORDER BY Salary, EmpId;
```

```text
Name   Salary     PctRank  CumeDist
-----  ---------  -------  --------
Sahil  40000.00   0.000    0.111
Meera  48000.00   0.125    0.222
Kabir  55000.00   0.250    0.333
Priya  60000.00   0.375    0.444
Amit   75000.00   0.500    0.556
Neha   82000.00   0.625    0.778     <- peers share values
Pooja  82000.00   0.625    0.778
Rohit  90000.00   0.875    0.889
Anita  150000.00  1.000    1.000
```

Read `CumeDist` as "this fraction of employees earn the same or less"; 77.8% earn 82,000 or less.

**Median salary**

```sql
SELECT DISTINCT
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Salary) OVER () AS MedianCont,  -- 75000
       PERCENTILE_DISC(0.5) WITHIN GROUP (ORDER BY Salary) OVER () AS MedianDisc   -- 75000.00
FROM Employees;
```

With 9 values the median is the 5th (Amit, 75,000). Per department, Claims shows the difference: `PERCENTILE_CONT` interpolates 51,500 between 48,000 and 55,000, while `PERCENTILE_DISC` returns the actual value 48,000. In SQL Server these two are only available as window functions (hence the `DISTINCT` and `OVER ()`); 2022+ also has `APPROX_PERCENTILE_CONT` / `APPROX_PERCENTILE_DISC` as normal aggregates.

## 8. Top N per Group

Compute a ranking in a CTE, then filter. This is the most common real-world use of window functions.

```sql
-- Two highest-paid employees per department
WITH Ranked AS (
    SELECT e.Name, d.Name AS Dept, e.Salary,
           ROW_NUMBER() OVER (PARTITION BY e.DeptId ORDER BY e.Salary DESC, e.EmpId) AS rn
    FROM Employees e
    JOIN Departments d ON d.DeptId = e.DeptId
)
SELECT Dept, Name, Salary
FROM Ranked
WHERE rn <= 2
ORDER BY Dept, rn;
-- Claims Kabir 55000 | Claims Meera 48000 | Finance Neha 82000 | Finance Pooja 82000
-- HR Priya 60000 | IT Anita 150000 | IT Rohit 90000
```

**Choose the ranking function by how ties should behave**

```sql
-- Top earner per department, ties included
WITH Ranked AS (
    SELECT DeptId, Name, Salary,
           RANK() OVER (PARTITION BY DeptId ORDER BY Salary DESC) AS rnk
    FROM Employees
    WHERE DeptId IS NOT NULL
)
SELECT DeptId, Name, Salary FROM Ranked WHERE rnk = 1 ORDER BY DeptId, Name;
-- 1 Anita | 2 Priya | 3 Neha | 3 Pooja | 4 Kabir      (ROW_NUMBER would return only one of Neha/Pooja)
```

**Latest claim per patient**

```sql
WITH Latest AS (
    SELECT pt.Name, c.ClaimId, c.ClaimDate, c.Status,
           ROW_NUMBER() OVER (PARTITION BY pt.PatientId ORDER BY c.ClaimDate DESC, c.ClaimId DESC) AS rn
    FROM Patients pt
    JOIN Policies p ON p.PatientId = pt.PatientId
    JOIN Claims   c ON c.PolicyId  = p.PolicyId
)
SELECT Name, ClaimId, ClaimDate, Status FROM Latest WHERE rn = 1 ORDER BY Name;
-- Arjun Mehta  1006 2024-08-11 Settled
-- Kavya Nair   1007 2025-11-05 Pending
-- Ravi Kumar   1002 2025-09-02 Pending
-- Sunita Shah  1004 2025-12-01 Rejected
```

| Approach | Good when |
| --- | --- |
| `ROW_NUMBER` in CTE + `WHERE rn <= N` | Scanning most of the table; simple and portable |
| `CROSS APPLY (SELECT TOP (N) ... ORDER BY ...)` | Few groups and an index on (group, order) columns (see **Joins**) |
| `TOP (1) WITH TIES ... ORDER BY ROW_NUMBER() OVER (...)` | One-liner trick for N = 1 |

## 9. The WINDOW Clause (SQL Server 2022+)

When several functions share the same window, name it once with `WINDOW` (requires database compatibility level 160). It goes after `HAVING` and before `ORDER BY`.

```sql
SELECT Name, DeptId, Salary,
       ROW_NUMBER() OVER w        AS RowInDept,
       SUM(Salary)  OVER w        AS RunningDeptTotal,
       AVG(Salary)  OVER wDept    AS DeptAvg
FROM Employees
WINDOW wDept AS (PARTITION BY DeptId),
       w     AS (wDept ORDER BY Salary DESC, EmpId ROWS UNBOUNDED PRECEDING)   -- builds on wDept
ORDER BY DeptId, RowInDept;
-- IT rows: Anita 1 150000 105000 | Rohit 2 240000 105000 | Amit 3 315000 105000
```

A named window can extend another one (add `ORDER BY` or a frame) as long as it does not override what the base window already defines. This removes copy-paste errors when the same `PARTITION BY ... ORDER BY ...` appears five times.

## 10. Window Functions vs GROUP BY

| | GROUP BY | Window function |
| --- | --- | --- |
| Rows returned | One per group | Every input row |
| Detail columns alongside totals | No (only grouped columns) | Yes |
| Running totals, ranks, previous row | No | Yes |
| Filter on the result | `HAVING` | Wrap in CTE / derived table, then `WHERE` |
| Allowed in | — | `SELECT` and `ORDER BY` only |
| Evaluated | Before `SELECT` | After `WHERE` / `GROUP BY` / `HAVING`, during `SELECT` |

```sql
-- GROUP BY: 5 rows (one per DeptId)
SELECT DeptId, AVG(Salary) AS DeptAvg FROM Employees GROUP BY DeptId;

-- Window: 9 rows, each with its department average
SELECT Name, DeptId, Salary, AVG(Salary) OVER (PARTITION BY DeptId) AS DeptAvg FROM Employees;
```

**Performance tips**

- A supporting index on `(PARTITION BY columns, ORDER BY columns) INCLUDE (selected columns)` lets SQL Server avoid a sort (the "POC" index: Partition, Order, Covering).
- Specify `ROWS` frames instead of relying on the default `RANGE`.
- In SQL Server 2019+ on rowstore, batch mode can speed up window aggregates on large data (Window Aggregate operator).
- Every distinct `OVER` specification may need its own sort; reuse the same window where possible.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Window functions keep every row; `GROUP BY` collapses rows.
- `PARTITION BY` = independent groups; `ORDER BY` inside `OVER` = order within the window; frame = rows around the current row.
- They can be used only in `SELECT` and `ORDER BY`; to filter, wrap in a CTE.
- They run after `WHERE`, `GROUP BY` and `HAVING`.
- `ROW_NUMBER` always unique; `RANK` leaves gaps after ties; `DENSE_RANK` does not; `NTILE` splits into n buckets with larger buckets first.
- Add a unique tie-breaker to `ORDER BY` for deterministic `ROW_NUMBER`.
- Default frame with `ORDER BY` is `RANGE ... CURRENT ROW`: peers are included and it is slower. Use `ROWS` for running totals.
- `LAST_VALUE` needs `ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING` (or use `FIRST_VALUE` with reversed order).
- `LAG`/`LEAD` read other rows by offset; third argument is the default.
- No `COUNT(DISTINCT) OVER`.
- `WINDOW` clause and `IGNORE NULLS` are SQL Server 2022+.

**Cheat sheet**

```sql
ROW_NUMBER() OVER (PARTITION BY DeptId ORDER BY Salary DESC, EmpId)
RANK()       OVER (ORDER BY Salary DESC)
DENSE_RANK() OVER (ORDER BY Salary DESC)
NTILE(4)     OVER (ORDER BY Salary DESC)

SUM(Salary) OVER ()                                   -- grand total on each row
SUM(Salary) OVER (PARTITION BY DeptId)                -- group total on each row
100.0 * Salary / SUM(Salary) OVER ()                  -- percent of total
SUM(Amount) OVER (ORDER BY ClaimDate ROWS UNBOUNDED PRECEDING)            -- running total
AVG(Amount) OVER (ORDER BY ClaimDate ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)  -- moving avg

LAG(Amount, 1, 0)  OVER (PARTITION BY PolicyId ORDER BY ClaimDate)
LEAD(ClaimDate)    OVER (PARTITION BY PolicyId ORDER BY ClaimDate)
FIRST_VALUE(Name)  OVER (PARTITION BY DeptId ORDER BY Salary DESC)
LAST_VALUE(Name)   OVER (PARTITION BY DeptId ORDER BY Salary DESC
                         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)

PERCENT_RANK() OVER (ORDER BY Salary)
CUME_DIST()    OVER (ORDER BY Salary)
PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Salary) OVER (PARTITION BY DeptId)

-- Top N per group
WITH r AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY DeptId ORDER BY Salary DESC) AS rn
           FROM Employees)
SELECT * FROM r WHERE rn <= 2;

-- 2022+
SELECT SUM(Salary) OVER w FROM Employees WINDOW w AS (PARTITION BY DeptId);
```

**Checklist**

- [ ] Explain PARTITION BY, ORDER BY and frame in the OVER clause
- [ ] Show ROW_NUMBER, RANK, DENSE_RANK and NTILE on the Neha/Pooja tie
- [ ] Find the Nth highest salary with DENSE_RANK
- [ ] Compute percent of department and company totals
- [ ] Write a running total and a year-to-date total with ROWS frames
- [ ] Explain why ROWS and RANGE differ for Neha and Pooja
- [ ] Use LAG to compute days since the previous claim
- [ ] Fix the LAST_VALUE default-frame bug
- [ ] Return the top 2 employees per department via a CTE
- [ ] Rewrite repeated OVER clauses with WINDOW (2022+)

**Interview questions (short answers)**

1. **What is a window function?** A function computed over a set of rows related to the current row, defined by OVER, that returns a value for every row without grouping them.
2. **Window function vs GROUP BY?** GROUP BY returns one row per group; window functions keep all rows and add the calculated value to each.
3. **ROW_NUMBER vs RANK vs DENSE_RANK?** ROW_NUMBER is always unique; RANK gives ties the same rank and skips numbers after; DENSE_RANK gives ties the same rank with no gaps.
4. **How do you find the 2nd highest salary?** `DENSE_RANK() OVER (ORDER BY Salary DESC) = 2` in a CTE (or `MAX` below the max, or `OFFSET 1 ROW FETCH NEXT 1 ROW ONLY` on distinct salaries).
5. **Can you use a window function in WHERE?** No (error 4108); compute it in a CTE or derived table and filter outside.
6. **What does PARTITION BY do?** Splits the rows into independent windows; the function restarts for each partition.
7. **What is the default frame?** With ORDER BY: RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW. Without ORDER BY: the whole partition.
8. **ROWS vs RANGE?** ROWS counts physical rows; RANGE includes all peer rows with the same ORDER BY value. ROWS is also faster.
9. **Why does LAST_VALUE return the current row?** The default frame ends at the current row; extend it to UNBOUNDED FOLLOWING.
10. **What do LAG and LEAD do?** Return a value from a previous or following row at a given offset, with an optional default.
11. **How do you calculate a running total?** `SUM(x) OVER (ORDER BY d ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`.
12. **How do you get the top N rows per group?** ROW_NUMBER (or RANK for ties) partitioned by the group in a CTE, then `WHERE rn <= N`; or CROSS APPLY with TOP.
13. **What does NTILE do with uneven rows?** Distributes rows into n groups; the first groups get one extra row each.
14. **PERCENTILE_CONT vs PERCENTILE_DISC?** CONT interpolates between values; DISC returns an actual value from the set.
15. **What is the WINDOW clause?** SQL Server 2022+ syntax to define a named window once and reuse it in several OVER clauses.
