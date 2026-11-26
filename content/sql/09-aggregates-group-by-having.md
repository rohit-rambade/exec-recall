# Aggregates, GROUP BY & HAVING

Summarise many rows into one value or one row per group: the aggregate functions and how they treat NULLs, the GROUP BY rules, HAVING vs WHERE, STRING_AGG, subtotals with ROLLUP, CUBE and GROUPING SETS, and conditional aggregation. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. Aggregate Functions at a Glance

An aggregate function takes a set of rows and returns **one value**. Without `GROUP BY` the whole result set is one group, so you get exactly one row back.

```sql
SELECT COUNT(*)    AS Employees,      -- 9
       SUM(Salary) AS TotalSalary,    -- 682000.00
       AVG(Salary) AS AvgSalary,      -- 75777.777777
       MIN(Salary) AS MinSalary,      -- 40000.00
       MAX(Salary) AS MaxSalary       -- 150000.00
FROM Employees;
```

| Function | Returns | NULLs | Works on |
| --- | --- | --- | --- |
| `COUNT(*)` | Number of rows (`INT`) | Counted (it counts rows, not values) | Any |
| `COUNT(col)` | Number of non-NULL values | Ignored | Any type |
| `COUNT(DISTINCT col)` | Number of distinct non-NULL values | Ignored | Any type |
| `COUNT_BIG(...)` | Same as `COUNT` but `BIGINT` | Same | Any type |
| `SUM(col)` | Total | Ignored | Numeric only |
| `AVG(col)` | Mean = SUM / COUNT(col) | Ignored (not treated as 0) | Numeric only |
| `MIN(col)` / `MAX(col)` | Smallest / largest | Ignored | Numbers, strings, dates |
| `STRING_AGG(col, sep)` | Concatenated string | Ignored | Strings (others converted) |

Other aggregates exist (`STDEV`, `STDEVP`, `VAR`, `VARP`, `CHECKSUM_AGG`, `APPROX_COUNT_DISTINCT` in 2019+, `APPROX_PERCENTILE_CONT` in 2022+) but the ones above cover almost every real query.

**MIN and MAX are not only for numbers**

```sql
SELECT MIN(HireDate) AS FirstHire,   -- 2015-06-01
       MAX(HireDate) AS LatestHire,  -- 2024-02-01
       MIN(Name)     AS FirstName,   -- Amit   (alphabetical)
       MAX(Name)     AS LastName     -- Sahil
FROM Employees;
```

**Aggregates over zero rows**

```sql
SELECT COUNT(*)    AS Cnt,     -- 0
       SUM(Salary) AS Total,   -- NULL  (not 0!)
       AVG(Salary) AS Avg,     -- NULL
       MAX(Salary) AS MaxSal   -- NULL
FROM Employees
WHERE DeptId = 5;              -- Legal has no employees
```

`COUNT` returns 0 for an empty set; every other aggregate returns NULL. Wrap with `ISNULL(SUM(...), 0)` when the caller expects a number. Note this still returns **one row** because there is no `GROUP BY`; with `GROUP BY` an empty input returns **no rows** at all.

## 2. COUNT(*) vs COUNT(col) vs COUNT(DISTINCT col)

```sql
SELECT COUNT(*)                  AS AllRows,        -- 9
       COUNT(Email)              AS WithEmail,      -- 8   (Sahil's Email is NULL)
       COUNT(DeptId)             AS WithDept,       -- 8   (Sahil has no DeptId)
       COUNT(DISTINCT DeptId)    AS DistinctDepts,  -- 4   (1, 2, 3, 4; NULL ignored)
       COUNT(ManagerId)          AS HaveManager,    -- 8   (Anita has none)
       COUNT(DISTINCT ManagerId) AS Managers        -- 4   (1, 2, 5, 6)
FROM Employees;
```

| Form | Counts | Typical use |
| --- | --- | --- |
| `COUNT(*)` | Every row, including rows where every column is NULL | "How many rows?" |
| `COUNT(1)` | Same as `COUNT(*)`; no performance difference | Style preference only |
| `COUNT(col)` | Rows where `col IS NOT NULL` | "How many have an email?" |
| `COUNT(DISTINCT col)` | Unique non-NULL values | "How many departments are used?" |

**The LEFT JOIN trap: COUNT(*) counts the NULL-extended row**

```sql
SELECT d.Name,
       COUNT(*)       AS CountStar,   -- wrong for empty departments
       COUNT(e.EmpId) AS CountEmp     -- right
FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
GROUP BY d.Name
ORDER BY d.Name;
```

```text
Name     CountStar  CountEmp
-------  ---------  --------
Claims   2          2
Finance  2          2
HR       1          1
IT       3          3
Legal    1          0        <- one NULL-extended row, but zero employees
```

Rule: after an outer join, count a **non-nullable column from the optional side** (usually its primary key).

`COUNT` returns `INT` and overflows above 2,147,483,647 rows; use `COUNT_BIG` for very large tables (and it is required in indexed views).

## 3. SUM, AVG, MIN, MAX and NULLs

All aggregates except `COUNT(*)` **skip NULLs**. This matters most for `AVG`, because the NULL rows are removed from both the total and the count.

`Claims.ApprovedAmount` is NULL for the two pending claims (1002, 1007) and 0 for the rejected one (1004).

```sql
SELECT COUNT(*)                         AS Claims,          -- 7
       COUNT(ApprovedAmount)            AS WithApproved,    -- 5
       SUM(ApprovedAmount)              AS TotalApproved,   -- 360000.00
       AVG(ApprovedAmount)              AS AvgIgnoringNull, -- 72000.000000  (360000 / 5)
       AVG(ISNULL(ApprovedAmount, 0))   AS AvgNullAsZero,   -- 51428.571428  (360000 / 7)
       MIN(ApprovedAmount)              AS MinApproved      -- 0.00  (the rejected claim; NULLs skipped)
FROM Claims;
```

Which average is "right" depends on the question. "Average approved amount among decided claims" is 72,000; "average approved per claim filed" is 51,428.57. Decide deliberately and say so in the column name.

**SUM of only NULLs is NULL**

```sql
SELECT SUM(ApprovedAmount)            AS RawSum,    -- NULL
       ISNULL(SUM(ApprovedAmount), 0) AS SafeSum    -- 0.00
FROM Claims
WHERE Status = 'Pending';
```

You may also see the message *"Warning: Null value is eliminated by an aggregate or other SET operation."* It is informational (controlled by `SET ANSI_WARNINGS`), not an error.

**DISTINCT inside SUM / AVG**

```sql
SELECT SUM(Salary)          AS SumAll,        -- 682000.00
       SUM(DISTINCT Salary) AS SumDistinct,   -- 600000.00  (82000 counted once)
       AVG(DISTINCT Salary) AS AvgDistinct    -- 75000.000000 (600000 / 8)
FROM Employees;
```

`SUM(DISTINCT ...)` is rarely what you want; it silently drops genuine duplicates such as Neha's and Pooja's equal salaries.

## 4. The Integer AVG Pitfall and Return Types

`AVG` returns the **same type family as its input**. For an integer column that means **integer division**: the fraction is truncated, not rounded.

```sql
-- Average number of claims per policy: counts are 2, 2, 2, 1
SELECT AVG(ClaimCount)         AS IntAvg,      -- 1          (7 / 4 truncated)
       AVG(ClaimCount * 1.0)   AS DecAvg,      -- 1.750000
       AVG(CAST(ClaimCount AS DECIMAL(10,2))) AS CastAvg   -- 1.750000
FROM (
    SELECT PolicyId, COUNT(*) AS ClaimCount    -- COUNT returns INT
    FROM Claims
    GROUP BY PolicyId
) AS t;
```

The same trap appears with plain division: `SELECT 7 / 4` returns `1`, `SELECT 7 / 4.0` returns `1.750000`.

| Input type | `SUM` returns | `AVG` returns |
| --- | --- | --- |
| `TINYINT`, `SMALLINT`, `INT` | `INT` | `INT` (truncated) |
| `BIGINT` | `BIGINT` | `BIGINT` |
| `DECIMAL(p, s)` | `DECIMAL(38, s)` | `DECIMAL(38, max(s, 6))` |
| `MONEY` | `MONEY` | `MONEY` |
| `FLOAT`, `REAL` | `FLOAT` | `FLOAT` |

That is why `AVG(Salary)` on `DECIMAL(10,2)` shows six decimals (`75777.777777`). Round for display with `CAST(AVG(Salary) AS DECIMAL(10,2))` → `75777.78`, or `ROUND(AVG(Salary), 2)` (which keeps the six-decimal type, `75777.780000`).

**SUM overflow:** `SUM` of a large `INT` column can raise *"Arithmetic overflow error converting expression to data type int"*. Fix with `SUM(CAST(col AS BIGINT))`.

## 5. GROUP BY Basics and Rules

`GROUP BY` splits rows into groups that share the same values in the grouping columns, then each aggregate runs once **per group**. The result has one row per group.

```sql
SELECT DeptId,
       COUNT(*)    AS Headcount,
       SUM(Salary) AS TotalSalary,
       AVG(Salary) AS AvgSalary,
       MAX(Salary) AS TopSalary
FROM Employees
GROUP BY DeptId
ORDER BY DeptId;
```

```text
DeptId  Headcount  TotalSalary  AvgSalary       TopSalary
------  ---------  -----------  --------------  ---------
NULL    1          40000.00     40000.000000    40000.00     <- Sahil: NULLs form ONE group
1       3          315000.00    105000.000000   150000.00
2       1          60000.00     60000.000000    60000.00
3       2          164000.00    82000.000000    82000.00
4       2          103000.00    51500.000000    55000.00
```

```mermaid
flowchart LR
    A[9 Employee rows] --> B{GROUP BY DeptId}
    B --> C1[NULL: Sahil]
    B --> C2[1: Anita, Rohit, Amit]
    B --> C3[2: Priya]
    B --> C4[3: Neha, Pooja]
    B --> C5[4: Kabir, Meera]
    C1 & C2 & C3 & C4 & C5 --> D[One output row per group]
```

**The golden rule**

Every column in the `SELECT` list must be either **in the GROUP BY** or **inside an aggregate**.

```sql
SELECT DeptId, Name, COUNT(*)      -- ERROR
FROM Employees
GROUP BY DeptId;
-- Msg 8120: Column 'Employees.Name' is invalid in the select list because it is not
-- contained in either an aggregate function or the GROUP BY clause.
```

A group has many names; SQL Server will not guess which one you want (MySQL's old behaviour of picking any value does not exist here). Either group by `Name` too, aggregate it (`MAX(Name)`, `STRING_AGG(Name, ', ')`), or use a window function if you need detail rows alongside totals.

**More rules**

- NULLs in a grouping column all fall into **one** group.
- You can group by a column you do not select (`GROUP BY DeptId` but select only `COUNT(*)`), though the result is then hard to read.
- You **cannot** use a `SELECT` alias in `GROUP BY` (it is evaluated before `SELECT`); repeat the expression or compute it in a derived table / `CROSS APPLY`. Aliases **are** allowed in `ORDER BY`.
- Without `ORDER BY`, group order is not guaranteed. Grouping does not sort.
- `GROUP BY` with no aggregates behaves like `SELECT DISTINCT`.
- Text grouping follows the column's collation: with the usual case-insensitive collation, `'Pune'` and `'PUNE'` are the same group.

**Grouping by several columns** makes one group per unique combination:

```sql
SELECT YEAR(ClaimDate) AS Yr, Status, COUNT(*) AS Claims, SUM(Amount) AS Total
FROM Claims
GROUP BY YEAR(ClaimDate), Status
ORDER BY Yr, Status;
```

```text
Yr    Status    Claims  Total
----  --------  ------  ---------
2024  Settled   2       310000.00
2025  Approved  1       30000.00
2025  Pending   2       135000.00
2025  Rejected  1       85000.00
2025  Settled   1       45000.00
```

**Group with a join to show names**

```sql
SELECT d.Name AS Dept, COUNT(*) AS Headcount, SUM(e.Salary) AS Total
FROM Employees e
JOIN Departments d ON d.DeptId = e.DeptId
GROUP BY d.Name                       -- group by the name you display
ORDER BY Total DESC;
-- IT       3  315000.00
-- Finance  2  164000.00
-- Claims   2  103000.00
-- HR       1   60000.00
```

When the display column is not unique on its own, group by the key *and* the name: `GROUP BY d.DeptId, d.Name`.

## 6. Grouping by Expressions

You can group by any deterministic expression; repeat the same expression in `SELECT`.

**Hires per year**

```sql
SELECT YEAR(HireDate) AS HireYear, COUNT(*) AS Hires
FROM Employees
GROUP BY YEAR(HireDate)
ORDER BY HireYear;
-- 2015 1 | 2019 2 | 2020 1 | 2021 2 | 2022 1 | 2023 1 | 2024 1
```

**Salary bands with CASE**

```sql
SELECT CASE WHEN Salary < 50000 THEN '1: < 50k'
            WHEN Salary < 80000 THEN '2: 50k-80k'
            ELSE '3: 80k+' END       AS Band,
       COUNT(*)                     AS People
FROM Employees
GROUP BY CASE WHEN Salary < 50000 THEN '1: < 50k'
              WHEN Salary < 80000 THEN '2: 50k-80k'
              ELSE '3: 80k+' END
ORDER BY Band;
-- 1: < 50k    2   (Meera, Sahil)
-- 2: 50k-80k  3   (Amit, Priya, Kabir)
-- 3: 80k+     4   (Anita, Rohit, Neha, Pooja)
```

**Avoid repeating the expression with CROSS APPLY**

```sql
SELECT b.Band, COUNT(*) AS People
FROM Employees e
CROSS APPLY (SELECT CASE WHEN e.Salary < 50000 THEN '1: < 50k'
                         WHEN e.Salary < 80000 THEN '2: 50k-80k'
                         ELSE '3: 80k+' END AS Band) AS b
GROUP BY b.Band
ORDER BY b.Band;
```

**Month buckets:** `GROUP BY YEAR(ClaimDate), MONTH(ClaimDate)`, or in SQL Server 2022+ `GROUP BY DATETRUNC(month, ClaimDate)`. Before 2022 the classic trick is `DATEADD(month, DATEDIFF(month, 0, ClaimDate), 0)`.

Grouping by a function of a column usually stops the optimizer from using an index seek on that column; for big tables consider a persisted computed column with an index.

## 7. HAVING vs WHERE

`WHERE` filters **rows before** grouping. `HAVING` filters **groups after** aggregation. Aggregates are allowed in `HAVING` but **not** in `WHERE`.

```sql
-- Departments with at least 2 people
SELECT DeptId, COUNT(*) AS Headcount
FROM Employees
GROUP BY DeptId
HAVING COUNT(*) >= 2
ORDER BY DeptId;
-- 1  3
-- 3  2
-- 4  2

SELECT DeptId FROM Employees WHERE COUNT(*) >= 2 GROUP BY DeptId;   -- ERROR
-- Msg 147: An aggregate may not appear in the WHERE clause unless it is in a subquery
-- contained in a HAVING clause or a select list...
```

**Using both: WHERE changes what HAVING sees**

```sql
-- Hospitals whose non-rejected claims total more than 100,000
SELECT HospitalId, COUNT(*) AS Claims, SUM(Amount) AS Total
FROM Claims
WHERE Status <> 'Rejected'          -- row filter: drops claim 1004 (85,000 at City Care)
GROUP BY HospitalId
HAVING SUM(Amount) > 100000         -- group filter
ORDER BY HospitalId;
-- 2  2  150000.00   (Lifeline)
-- 3  2  310000.00   (Apollo Plus)
-- City Care (1) has only 45,000 + 15,000 = 60,000 left after WHERE, so it is filtered out
```

**Logical query processing order**

```mermaid
flowchart LR
    F[FROM / JOIN] --> W[WHERE] --> G[GROUP BY] --> H[HAVING] --> S[SELECT] --> D[DISTINCT] --> O[ORDER BY] --> T[TOP / OFFSET]
```

This order explains most rules on this page: `WHERE` cannot see aggregates (they do not exist yet), `SELECT` aliases cannot be used in `WHERE`, `GROUP BY` or `HAVING`, but can be used in `ORDER BY`.

| | WHERE | HAVING |
| --- | --- | --- |
| Filters | Individual rows | Groups |
| Runs | Before GROUP BY | After GROUP BY |
| Aggregates allowed | No | Yes |
| Non-aggregated columns | Any column | Only GROUP BY columns |
| Works without GROUP BY | Yes | Yes (whole table is one group) |
| Performance | Reduces rows early, can use indexes | Runs on aggregated result |

**Tip:** put a condition on a plain grouping column in `WHERE`, not `HAVING`. `HAVING DeptId = 1` works but filters after doing all the grouping work; `WHERE DeptId = 1` filters first. (The optimizer often rewrites it, but write it correctly.)

`HAVING` without `GROUP BY` treats the whole table as one group:

```sql
SELECT SUM(Amount) AS Total FROM Claims HAVING SUM(Amount) > 500000;   -- 605000.00 (one row)
```

## 8. STRING_AGG (SQL Server 2017+)

`STRING_AGG(expression, separator)` concatenates values in a group into one string. NULL values are skipped (no doubled separators).

```sql
SELECT d.Name AS Dept,
       STRING_AGG(e.Name, ', ') WITHIN GROUP (ORDER BY e.Name) AS Members
FROM Departments d
JOIN Employees e ON e.DeptId = d.DeptId
GROUP BY d.Name
ORDER BY d.Name;
```

```text
Dept     Members
-------  ------------------
Claims   Kabir, Meera
Finance  Neha, Pooja
HR       Priya
IT       Amit, Anita, Rohit
```

With `LEFT JOIN`, Legal would appear with `Members = NULL` (all inputs NULL gives NULL, not an empty string).

**Key points**

- `WITHIN GROUP (ORDER BY ...)` controls the order inside the string. Without it the order is **not guaranteed**.
- The separator can be any string literal or variable: `', '`, `CHAR(13) + CHAR(10)`, `' | '`.
- Return type follows the input: `VARCHAR`/`NVARCHAR` up to 8000 bytes. If the result can exceed that you get *"STRING_AGG aggregation result exceeded the limit of 8000 bytes"*; cast the input to `MAX`: `STRING_AGG(CAST(Name AS VARCHAR(MAX)), ',')`.
- Non-string inputs are converted: `STRING_AGG(ClaimId, ',')` works.
- There is **no** `STRING_AGG(DISTINCT ...)`. Remove duplicates first:

```sql
-- Hospitals visited by each patient, without duplicates
SELECT t.Patient,
       STRING_AGG(t.Hospital, ', ') WITHIN GROUP (ORDER BY t.Hospital) AS Hospitals
FROM (
    SELECT DISTINCT pt.Name AS Patient, h.Name AS Hospital
    FROM Patients pt
    JOIN Policies  p ON p.PatientId  = pt.PatientId
    JOIN Claims    c ON c.PolicyId   = p.PolicyId
    JOIN Hospitals h ON h.HospitalId = c.HospitalId
) AS t
GROUP BY t.Patient
ORDER BY t.Patient;
-- Arjun Mehta  Apollo Plus            (two claims there, listed once)
-- Kavya Nair   City Care
-- Ravi Kumar   City Care, Lifeline
-- Sunita Shah  City Care, Lifeline
```

Without `GROUP BY`, `STRING_AGG` builds one string for the whole table:

```sql
SELECT STRING_AGG(Email, '; ') WITHIN GROUP (ORDER BY EmpId) AS MailingList
FROM Employees;   -- 8 addresses; Sahil's NULL email is skipped
```

Before 2017, the same thing was done with `STUFF(... FOR XML PATH(''))`, covered on the **PIVOT, JSON & XML** page. The reverse operation, splitting a string into rows, is `STRING_SPLIT` (2016+; `enable_ordinal` argument in 2022+).

## 9. ROLLUP, CUBE and GROUPING SETS

These produce **subtotal and grand-total rows** in the same result set. Subtotal rows show `NULL` in the columns that were "rolled up".

### ROLLUP: hierarchical subtotals

`ROLLUP(a, b)` = groups `(a, b)`, `(a)`, `()`. Use it for natural hierarchies: year → status, country → city.

```sql
SELECT YEAR(ClaimDate) AS Yr, Status, SUM(Amount) AS Total
FROM Claims
GROUP BY ROLLUP (YEAR(ClaimDate), Status)
ORDER BY GROUPING(YEAR(ClaimDate)), Yr, GROUPING(Status), Status;
```

```text
Yr    Status    Total
----  --------  ---------
2024  Settled   310000.00
2024  NULL      310000.00   <- 2024 subtotal
2025  Approved  30000.00
2025  Pending   135000.00
2025  Rejected  85000.00
2025  Settled   45000.00
2025  NULL      295000.00   <- 2025 subtotal
NULL  NULL      605000.00   <- grand total
```

8 rows: 5 detail + 2 year subtotals + 1 grand total. Column order matters: `ROLLUP(Status, YEAR(ClaimDate))` would subtotal by status instead.

### CUBE: every combination

`CUBE(a, b)` = `(a, b)`, `(a)`, `(b)`, `()`. With n columns you get 2^n grouping combinations.

```sql
SELECT YEAR(ClaimDate) AS Yr, Status, SUM(Amount) AS Total
FROM Claims
GROUP BY CUBE (YEAR(ClaimDate), Status);
```

That returns the 8 ROLLUP rows **plus** 4 per-status totals across all years:

```text
NULL  Approved  30000.00
NULL  Pending   135000.00
NULL  Rejected  85000.00
NULL  Settled   355000.00    (45000 + 250000 + 60000)
```

12 rows in total.

### GROUPING SETS: exactly the groups you list

```sql
SELECT YEAR(ClaimDate) AS Yr, Status, SUM(Amount) AS Total
FROM Claims
GROUP BY GROUPING SETS ( (YEAR(ClaimDate)), (Status), () )
ORDER BY GROUPING(YEAR(ClaimDate)), Yr, GROUPING(Status), Status;
```

```text
Yr    Status    Total
----  --------  ---------
2024  NULL      310000.00   <- by year
2025  NULL      295000.00
NULL  Approved  30000.00    <- by status
NULL  Pending   135000.00
NULL  Rejected  85000.00
NULL  Settled   355000.00
NULL  NULL      605000.00   <- grand total ()
```

It is equivalent to a `UNION ALL` of three `GROUP BY` queries but reads the table once.

| Syntax | Groups produced for (a, b) |
| --- | --- |
| `GROUP BY a, b` | (a, b) |
| `ROLLUP (a, b)` | (a, b), (a), () |
| `CUBE (a, b)` | (a, b), (a), (b), () |
| `GROUPING SETS ((a), (b))` | (a), (b) |
| `GROUPING SETS ((a, b), ())` | (a, b), () |

The older `GROUP BY a, b WITH ROLLUP` / `WITH CUBE` syntax still works but is non-standard; prefer the ISO forms above.

## 10. GROUPING() and GROUPING_ID()

A `NULL` in a subtotal row is ambiguous when the data itself contains NULLs. `GROUPING(col)` returns **1** if the column was aggregated away in this row (a subtotal) and **0** if it is a real group value (even a real NULL).

Sahil's `DeptId` is a real NULL, so `ROLLUP(DeptId)` produces two NULL rows:

```sql
SELECT CASE WHEN GROUPING(DeptId) = 1 THEN 'All departments'
            WHEN DeptId IS NULL       THEN 'No department'
            ELSE CAST(DeptId AS VARCHAR(10)) END   AS Dept,
       GROUPING(DeptId) AS IsTotal,
       COUNT(*)         AS Headcount,
       SUM(Salary)      AS Total
FROM Employees
GROUP BY ROLLUP (DeptId)
ORDER BY GROUPING(DeptId), DeptId;
```

```text
Dept             IsTotal  Headcount  Total
---------------  -------  ---------  ---------
No department    0        1          40000.00    <- real NULL group (Sahil)
1                0        3          315000.00
2                0        1          60000.00
3                0        2          164000.00
4                0        2          103000.00
All departments  1        9          682000.00   <- ROLLUP total
```

`ISNULL(DeptId, 'Total')` would have mislabelled Sahil's row; always use `GROUPING()`.

**GROUPING_ID(a, b, ...)** returns the `GROUPING` bits as one integer (first column = highest bit):

```sql
SELECT YEAR(ClaimDate) AS Yr, Status, SUM(Amount) AS Total,
       GROUPING_ID(YEAR(ClaimDate), Status) AS Level
FROM Claims
GROUP BY CUBE (YEAR(ClaimDate), Status);
```

| GROUPING(Yr) | GROUPING(Status) | GROUPING_ID | Row type |
| --- | --- | --- | --- |
| 0 | 0 | 0 | Detail (year + status) |
| 0 | 1 | 1 | Year subtotal |
| 1 | 0 | 2 | Status subtotal |
| 1 | 1 | 3 | Grand total |

Use it to filter (`HAVING GROUPING_ID(...) IN (0, 3)`), to sort totals last, or to label rows in reports.

## 11. Conditional Aggregation with SUM(CASE ...)

Put a `CASE` **inside** the aggregate to count or sum only the rows that match a condition. One pass over the table produces many filtered totals side by side. This is the most useful aggregation trick for reports and the portable alternative to `PIVOT`.

```sql
SELECT h.Name                                                      AS Hospital,
       COUNT(c.ClaimId)                                            AS Claims,
       SUM(CASE WHEN c.Status = 'Pending'  THEN 1 ELSE 0 END)      AS Pending,
       SUM(CASE WHEN c.Status IN ('Approved', 'Settled')
                THEN 1 ELSE 0 END)                                 AS Accepted,
       COUNT(CASE WHEN c.Status = 'Rejected' THEN 1 END)           AS Rejected,
       SUM(ISNULL(c.ApprovedAmount, 0))                            AS ApprovedTotal
FROM Hospitals h
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
GROUP BY h.HospitalId, h.Name
ORDER BY h.HospitalId;
```

```text
Hospital     Claims  Pending  Accepted  Rejected  ApprovedTotal
-----------  ------  -------  --------  --------  -------------
City Care    3       1        1         1         40000.00
Lifeline     2       1        1         0         30000.00
Apollo Plus  2       0        2         0         290000.00
Sunrise      0       0        0         0         0.00
```

**Patterns**

| Goal | Expression |
| --- | --- |
| Count matching rows | `SUM(CASE WHEN cond THEN 1 ELSE 0 END)` or `COUNT(CASE WHEN cond THEN 1 END)` |
| Sum matching values | `SUM(CASE WHEN cond THEN Amount ELSE 0 END)` |
| Average of a subset | `AVG(CASE WHEN cond THEN Amount END)` (no `ELSE`, so others are NULL and ignored) |
| Percentage | `100.0 * SUM(CASE WHEN cond THEN 1 ELSE 0 END) / COUNT(*)` |
| Short form | `SUM(IIF(cond, 1, 0))` (2012+) |

`COUNT(CASE ... THEN 1 END)` works because the missing `ELSE` yields NULL, which `COUNT` ignores. Do **not** write `COUNT(CASE ... THEN 1 ELSE 0 END)`: 0 is not NULL, so it counts every row.

**Year-by-status grid (a hand-made pivot)**

```sql
SELECT YEAR(ClaimDate) AS Yr,
       SUM(CASE WHEN Status = 'Settled'  THEN Amount ELSE 0 END) AS Settled,
       SUM(CASE WHEN Status = 'Approved' THEN Amount ELSE 0 END) AS Approved,
       SUM(CASE WHEN Status = 'Pending'  THEN Amount ELSE 0 END) AS Pending,
       SUM(CASE WHEN Status = 'Rejected' THEN Amount ELSE 0 END) AS Rejected,
       AVG(CASE WHEN Status = 'Settled'  THEN Amount END)        AS AvgSettled
FROM Claims
GROUP BY YEAR(ClaimDate)
ORDER BY Yr;
```

```text
Yr    Settled    Approved  Pending    Rejected  AvgSettled
----  ---------  --------  ---------  --------  -------------
2024  310000.00  0.00      0.00       0.00      155000.000000
2025  45000.00   30000.00  135000.00  85000.00  45000.000000
```

**Percentage of employees earning 80k+ per department**

```sql
SELECT d.Name,
       COUNT(e.EmpId) AS Headcount,
       CAST(100.0 * SUM(CASE WHEN e.Salary >= 80000 THEN 1 ELSE 0 END)
            / NULLIF(COUNT(e.EmpId), 0) AS DECIMAL(5,1)) AS Pct80kPlus
FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
GROUP BY d.DeptId, d.Name
ORDER BY d.DeptId;
-- IT       3  66.7
-- HR       1  0.0
-- Finance  2  100.0
-- Claims   2  0.0
-- Legal    0  NULL    (NULLIF avoids divide-by-zero)
```

`NULLIF(x, 0)` turns a zero divisor into NULL, so the division returns NULL instead of raising *"Divide by zero error encountered"*.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `COUNT(*)` counts rows; `COUNT(col)` counts non-NULL values; `COUNT(DISTINCT col)` counts unique non-NULL values.
- All aggregates except `COUNT(*)` ignore NULLs. `AVG` divides by the non-NULL count, not the row count.
- Over zero rows, `COUNT` is 0 and every other aggregate is NULL.
- `AVG` of an integer column does integer division; multiply by `1.0` or cast to `DECIMAL`.
- Every selected column must be grouped or aggregated (error 8120).
- NULL grouping values form a single group.
- `WHERE` filters rows before grouping; `HAVING` filters groups after. Aggregates only in `HAVING`.
- SELECT aliases cannot be used in `WHERE`, `GROUP BY` or `HAVING`; they can in `ORDER BY`.
- After a `LEFT JOIN`, count the optional table's key, not `*`.
- `STRING_AGG` (2017+) needs `WITHIN GROUP (ORDER BY ...)` for a predictable order and has no `DISTINCT`.
- `ROLLUP` = hierarchy subtotals, `CUBE` = all combinations, `GROUPING SETS` = exactly what you list.
- Use `GROUPING()` / `GROUPING_ID()` to tell subtotal NULLs from real NULLs.
- Conditional aggregation (`SUM(CASE ...)`) builds many filtered totals in one pass.

**Cheat sheet**

```sql
-- Counting
COUNT(*)  COUNT(col)  COUNT(DISTINCT col)  COUNT_BIG(*)

-- NULL-safe and type-safe aggregates
ISNULL(SUM(Amount), 0)
AVG(IntCol * 1.0)                       -- avoid integer AVG
CAST(AVG(Salary) AS DECIMAL(10,2))      -- display rounding
x / NULLIF(y, 0)                        -- avoid divide by zero

-- Group, filter rows, filter groups, sort
SELECT DeptId, COUNT(*) AS Cnt, SUM(Salary) AS Total
FROM Employees
WHERE Salary > 0
GROUP BY DeptId
HAVING COUNT(*) >= 2
ORDER BY Total DESC;

-- Concatenate (2017+)
STRING_AGG(Name, ', ') WITHIN GROUP (ORDER BY Name)

-- Subtotals
GROUP BY ROLLUP (Yr, Status)            -- (Yr,Status), (Yr), ()
GROUP BY CUBE (Yr, Status)              -- + (Status)
GROUP BY GROUPING SETS ((Yr), (Status), ())
GROUPING(col)                           -- 1 = subtotal row
GROUPING_ID(a, b)                       -- bitmask: a=2, b=1

-- Conditional aggregation
SUM(CASE WHEN Status = 'Pending' THEN 1 ELSE 0 END)
COUNT(CASE WHEN Status = 'Pending' THEN 1 END)
AVG(CASE WHEN Status = 'Settled' THEN Amount END)
```

**Checklist**

- [ ] Predict `COUNT(*)`, `COUNT(Email)` and `COUNT(DISTINCT DeptId)` on Employees (9, 8, 4)
- [ ] Explain why `AVG(ApprovedAmount)` is 72,000 but `AVG(ISNULL(ApprovedAmount, 0))` is 51,428.57
- [ ] Fix an integer `AVG` that returns 1 instead of 1.75
- [ ] Write a GROUP BY with a join and explain error 8120
- [ ] Use WHERE and HAVING together and say which runs first
- [ ] Build a comma-separated list per group with `STRING_AGG ... WITHIN GROUP`
- [ ] Produce subtotals with ROLLUP and label them with `GROUPING()`
- [ ] Explain the difference between ROLLUP, CUBE and GROUPING SETS
- [ ] Write a status-by-year report with `SUM(CASE ...)`

**Interview questions (short answers)**

1. **COUNT(*) vs COUNT(column)?** `COUNT(*)` counts all rows; `COUNT(column)` counts only rows where that column is not NULL.
2. **Is COUNT(1) faster than COUNT(*)?** No. SQL Server treats them the same.
3. **How do aggregates treat NULLs?** They ignore them (except `COUNT(*)`). `AVG` therefore divides by the non-NULL count.
4. **What does SUM return when no rows match?** NULL. Use `ISNULL(SUM(x), 0)` if you need 0. `COUNT` returns 0.
5. **Why does AVG of an INT column lose decimals?** `AVG` returns the input type, so integers use integer division. Cast to decimal or multiply by 1.0.
6. **WHERE vs HAVING?** `WHERE` filters rows before grouping and cannot use aggregates; `HAVING` filters groups after aggregation.
7. **Can you use a SELECT alias in GROUP BY or HAVING?** No, they are processed before SELECT. You can use it in ORDER BY.
8. **Can you select a column that is not in GROUP BY?** Only inside an aggregate; otherwise error 8120.
9. **How are NULLs grouped?** All NULLs go into one group.
10. **ROLLUP vs CUBE?** ROLLUP gives hierarchical subtotals left to right plus a grand total; CUBE gives subtotals for every combination of the columns.
11. **What are GROUPING SETS?** A way to list exactly which groupings to compute in one query, like a UNION ALL of several GROUP BYs but with one scan.
12. **What does GROUPING() return?** 1 if the column is aggregated in that row (subtotal/total), 0 for a normal group value, so you can tell subtotal NULLs from real NULLs.
13. **How do you concatenate values per group?** `STRING_AGG(col, ', ') WITHIN GROUP (ORDER BY col)` in 2017+; `STUFF` + `FOR XML PATH('')` in older versions.
14. **What is conditional aggregation?** Putting a CASE inside an aggregate, e.g. `SUM(CASE WHEN Status = 'Pending' THEN 1 ELSE 0 END)`, to compute several filtered totals in one pass.
15. **Why does COUNT(*) show 1 for a department with no employees after a LEFT JOIN?** The LEFT JOIN produces one NULL-extended row; count the employee key (`COUNT(e.EmpId)`) instead.
