# Joins

Combine rows from two or more tables: INNER, LEFT, RIGHT, FULL OUTER, CROSS and SELF joins, multi-table joins, semi-joins and anti-joins, the ON vs WHERE trap with outer joins, non-equi joins, row multiplication, and CROSS APPLY / OUTER APPLY. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. What a Join Does

A join matches rows of one table with rows of another using a condition in the `ON` clause, usually "foreign key = primary key". Each output row is built from one row of each side.

The edge cases in the sample data make the differences between join types visible:

| Edge case | Why it matters |
| --- | --- |
| `Legal` department has no employees | Appears only in RIGHT/FULL joins from Employees (or LEFT from Departments) |
| `Sahil` has `DeptId = NULL` | Appears only in LEFT/FULL joins from Employees |
| `Anita` has no manager | Disappears in an INNER self-join |
| Patient `Imran Khan` has no policy | Anti-join target |
| Hospital `Sunrise` has no claims | Anti-join target |

**Venn-style picture of Employees (E) and Departments (D)**

```text
   Employees only        Both (matched)           Departments only
  +--------------+   +--------------------+   +-----------------+
  | Sahil        |   | 8 rows:            |   | Legal           |
  | (DeptId NULL)|   | Anita .. Pooja     |   | (no employees)  |
  +--------------+   +--------------------+   +-----------------+

INNER JOIN       -> only the 8 matched rows
LEFT JOIN  (E→D) -> 8 matched + Sahil with NULL dept         = 9
RIGHT JOIN (E→D) -> 8 matched + Legal with NULL employee     = 9
FULL JOIN        -> 8 matched + Sahil + Legal                = 10
CROSS JOIN       -> every employee with every department     = 9 x 5 = 45
```

Venn diagrams are only an approximation: a join can return **more** rows than either table when keys repeat (section 11).

## 2. INNER JOIN

Returns only rows that have a match on both sides. `JOIN` on its own means `INNER JOIN`.

```sql
SELECT e.EmpId, e.Name, d.Name AS Dept, d.City
FROM Employees e
INNER JOIN Departments d ON d.DeptId = e.DeptId
ORDER BY e.EmpId;
```

```text
EmpId  Name   Dept     City
-----  -----  -------  ------
1      Anita  IT       Pune
2      Rohit  IT       Pune
3      Amit   IT       Pune
4      Priya  HR       Mumbai
5      Neha   Finance  Pune
6      Kabir  Claims   Mumbai
7      Meera  Claims   Mumbai
9      Pooja  Finance  Pune
```

8 rows. Sahil is missing (NULL never equals anything) and Legal is missing (no employee points to it).

**Notes**

- Use table aliases (`e`, `d`) and prefix every column; it avoids *"Ambiguous column name"* errors (both tables have `Name`) and makes queries readable.
- The old comma syntax `FROM Employees e, Departments d WHERE e.DeptId = d.DeptId` gives the same result but is easy to turn into an accidental cross join. Use explicit `JOIN ... ON`.
- For INNER JOIN, a condition in `ON` or in `WHERE` gives the same result. For outer joins it does not (section 8).

## 3. LEFT, RIGHT and FULL OUTER JOIN

### LEFT (OUTER) JOIN

All rows from the **left** table, plus matching rows from the right; columns from the right are NULL where there is no match.

```sql
SELECT e.Name, d.Name AS Dept
FROM Employees e
LEFT JOIN Departments d ON d.DeptId = e.DeptId
ORDER BY e.EmpId;
-- Anita IT | Rohit IT | Amit IT | Priya HR | Neha Finance | Kabir Claims
-- Meera Claims | Sahil NULL | Pooja Finance                         -> 9 rows
```

### RIGHT (OUTER) JOIN

All rows from the **right** table. It is a LEFT JOIN with the tables swapped; most teams write LEFT JOIN only, for consistency.

```sql
SELECT e.Name, d.Name AS Dept
FROM Employees e
RIGHT JOIN Departments d ON d.DeptId = e.DeptId
ORDER BY d.DeptId, e.EmpId;
-- 8 matched rows + (NULL, Legal)                                    -> 9 rows

-- Same result, written as LEFT JOIN
SELECT e.Name, d.Name AS Dept
FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId;
```

### FULL (OUTER) JOIN

All rows from both sides: matched rows, plus unmatched rows from each side padded with NULLs.

```sql
SELECT e.Name, d.Name AS Dept
FROM Employees e
FULL JOIN Departments d ON d.DeptId = e.DeptId
ORDER BY d.DeptId, e.EmpId;
```

```text
Name   Dept
-----  -------
Sahil  NULL       <- employee without department (NULL sorts first)
Anita  IT
Rohit  IT
Amit   IT
Priya  HR
Neha   Finance
Pooja  Finance
Kabir  Claims
Meera  Claims
NULL   Legal      <- department without employees
```

10 rows. A FULL JOIN is handy for **reconciliation**: comparing two lists and showing what is only on the left, only on the right, or in both.

```sql
SELECT CASE WHEN e.EmpId IS NULL THEN 'Dept only'
            WHEN d.DeptId IS NULL THEN 'Employee only'
            ELSE 'Both' END AS Side,
       COUNT(*) AS Cnt
FROM Employees e
FULL JOIN Departments d ON d.DeptId = e.DeptId
GROUP BY CASE WHEN e.EmpId IS NULL THEN 'Dept only'
              WHEN d.DeptId IS NULL THEN 'Employee only'
              ELSE 'Both' END;
-- Both 8 | Dept only 1 | Employee only 1
```

To test "no match", check a column that is **NOT NULL in the table**, usually the primary key (`d.DeptId IS NULL`), not a nullable column such as `Email`.

## 4. CROSS JOIN

Every row of the left table combined with every row of the right table (Cartesian product). No `ON` clause.

```sql
SELECT d.Name AS Dept, h.Name AS Hospital
FROM Departments d
CROSS JOIN Hospitals h;
-- 5 departments x 4 hospitals = 20 rows
```

**Real uses**

- Build a full grid before a LEFT JOIN, so combinations with no data still appear (e.g. every hospital for every year, then left join the claims).
- Generate test data or combine with a numbers/calendar table.

```sql
-- Claims count for every hospital x year, including zeros
SELECT h.Name, y.Yr, COUNT(c.ClaimId) AS Claims
FROM Hospitals h
CROSS JOIN (VALUES (2024), (2025)) AS y(Yr)
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId AND YEAR(c.ClaimDate) = y.Yr
GROUP BY h.HospitalId, h.Name, y.Yr
ORDER BY h.HospitalId, y.Yr;
```

```text
Name         Yr    Claims
-----------  ----  ------
City Care    2024  0
City Care    2025  3
Lifeline     2024  0
Lifeline     2025  2
Apollo Plus  2024  2
Apollo Plus  2025  0
Sunrise      2024  0
Sunrise      2025  0
```

A missing or wrong `ON` condition turns into an accidental cross join; if a result suddenly has "rows x rows" rows, check the join condition first.

## 5. SELF JOIN (Employee → Manager)

A self join joins a table to itself using two aliases. `Employees.ManagerId` points to another row's `EmpId`.

```sql
SELECT e.Name AS Employee, m.Name AS Manager
FROM Employees e
LEFT JOIN Employees m ON m.EmpId = e.ManagerId
ORDER BY e.EmpId;
```

```text
Employee  Manager
--------  -------
Anita     NULL      <- top of hierarchy (lost with INNER JOIN)
Rohit     Anita
Amit      Rohit
Priya     Anita
Neha      Anita
Kabir     Anita
Meera     Kabir
Sahil     Anita
Pooja     Neha
```

With `INNER JOIN` the result has 8 rows (Anita drops out). Use `ISNULL(m.Name, '(none)')` for display.

**Direct reports per manager**

```sql
SELECT m.Name AS Manager, COUNT(*) AS DirectReports
FROM Employees e
JOIN Employees m ON m.EmpId = e.ManagerId
GROUP BY m.EmpId, m.Name
ORDER BY DirectReports DESC, m.Name;
-- Anita 5 | Kabir 1 | Neha 1 | Rohit 1
```

**Employees earning at least as much as their manager**

```sql
SELECT e.Name, e.Salary, m.Name AS Manager, m.Salary AS MgrSalary
FROM Employees e
JOIN Employees m ON m.EmpId = e.ManagerId
WHERE e.Salary >= m.Salary;
-- Pooja 82000.00 Neha 82000.00
```

**Pairs of colleagues in the same department** (use `<` to avoid self-pairs and mirrored duplicates):

```sql
SELECT a.Name AS Emp1, b.Name AS Emp2, a.DeptId
FROM Employees a
JOIN Employees b ON b.DeptId = a.DeptId AND a.EmpId < b.EmpId
ORDER BY a.DeptId, a.EmpId, b.EmpId;
-- Anita-Rohit, Anita-Amit, Rohit-Amit (IT) | Neha-Pooja (3) | Kabir-Meera (4)   -> 5 rows
```

With `<>` instead of `<` you would get 10 rows (each pair twice); with no extra condition 18 rows (each person also paired with themselves). Sahil pairs with nobody because `NULL = NULL` is not true.

For all levels of the hierarchy (manager's manager and so on), use a recursive CTE: see **CTEs & Recursive Queries**.

## 6. Joining Three or More Tables

Each `JOIN` adds one table to the result built so far. Follow the foreign keys: Claims → Policies → Patients, and Claims → Hospitals.

```sql
SELECT c.ClaimId,
       pt.Name     AS Patient,
       p.PolicyNo,
       h.Name      AS Hospital,
       c.Amount,
       c.Status
FROM Claims c
JOIN Policies  p  ON p.PolicyId   = c.PolicyId
JOIN Patients  pt ON pt.PatientId = p.PatientId
JOIN Hospitals h  ON h.HospitalId = c.HospitalId
ORDER BY c.ClaimId;
```

```text
ClaimId  Patient      PolicyNo  Hospital     Amount     Status
-------  -----------  --------  -----------  ---------  --------
1001     Ravi Kumar   POL-1001  City Care    45000.00   Settled
1002     Ravi Kumar   POL-1001  Lifeline     120000.00  Pending
1003     Sunita Shah  POL-1002  Lifeline     30000.00   Approved
1004     Sunita Shah  POL-1002  City Care    85000.00   Rejected
1005     Arjun Mehta  POL-1003  Apollo Plus  250000.00  Settled
1006     Arjun Mehta  POL-1003  Apollo Plus  60000.00   Settled
1007     Kavya Nair   POL-1004  City Care    15000.00   Pending
```

**Starting from the "all rows" side with LEFT JOINs**

```sql
SELECT pt.Name, COUNT(c.ClaimId) AS Claims, ISNULL(SUM(c.Amount), 0) AS TotalClaimed
FROM Patients pt
LEFT JOIN Policies p ON p.PatientId = pt.PatientId
LEFT JOIN Claims   c ON c.PolicyId  = p.PolicyId
GROUP BY pt.PatientId, pt.Name
ORDER BY pt.PatientId;
-- Ravi Kumar   2  165000.00
-- Sunita Shah  2  115000.00
-- Arjun Mehta  2  310000.00
-- Kavya Nair   1   15000.00
-- Imran Khan   0       0.00
```

**The chain trap: an INNER JOIN after a LEFT JOIN undoes it**

```sql
SELECT pt.Name, c.ClaimId
FROM Patients pt
LEFT JOIN Policies p ON p.PatientId = pt.PatientId
JOIN Claims c        ON c.PolicyId  = p.PolicyId;   -- INNER: p.PolicyId is NULL for Imran
-- Imran disappears: 7 rows, not 8
```

Once a table is outer-joined, every later join that depends on it should also be `LEFT JOIN` (or nest the inner join: `LEFT JOIN (Policies p JOIN Claims c ON ...) ON p.PatientId = pt.PatientId`).

**Join order:** for INNER joins the written order does not change the result, and the optimizer picks the physical order itself. With outer joins the order is part of the meaning.

## 7. Semi-Joins and Anti-Joins

A **semi-join** returns rows from A that have *at least one* match in B, each A row once. An **anti-join** returns rows from A that have *no* match in B. SQL has no keyword for them; you write them with `EXISTS`, `IN`, or an outer join.

### Semi-join: hospitals that have claims

```sql
-- Wrong: a plain join repeats each hospital per claim
SELECT h.Name FROM Hospitals h JOIN Claims c ON c.HospitalId = h.HospitalId;
-- City Care x3, Lifeline x2, Apollo Plus x2  -> 7 rows

-- Right: EXISTS returns each hospital once
SELECT h.Name
FROM Hospitals h
WHERE EXISTS (SELECT 1 FROM Claims c WHERE c.HospitalId = h.HospitalId);
-- City Care, Lifeline, Apollo Plus  -> 3 rows

-- Also fine
SELECT h.Name FROM Hospitals h
WHERE h.HospitalId IN (SELECT c.HospitalId FROM Claims c);
```

`SELECT DISTINCT ... JOIN` also works but does extra work and hides accidental duplicates.

### Anti-join: rows with no match

```sql
-- 1) LEFT JOIN ... IS NULL
SELECT h.Name
FROM Hospitals h
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
WHERE c.ClaimId IS NULL;                           -- Sunrise

-- 2) NOT EXISTS (preferred: clear and NULL-safe)
SELECT pt.Name
FROM Patients pt
WHERE NOT EXISTS (SELECT 1 FROM Policies p WHERE p.PatientId = pt.PatientId);   -- Imran Khan

-- 3) EXCEPT on keys
SELECT DeptId FROM Departments
EXCEPT
SELECT DeptId FROM Employees;                      -- 5 (Legal)
```

**Avoid `NOT IN` with a nullable column:**

```sql
SELECT d.Name FROM Departments d
WHERE d.DeptId NOT IN (SELECT e.DeptId FROM Employees e);
-- returns NOTHING, because Sahil's DeptId is NULL in the list
```

`x NOT IN (1, 2, NULL)` means `x <> 1 AND x <> 2 AND x <> NULL`, and `x <> NULL` is UNKNOWN, so no row qualifies. `NOT EXISTS` returns Legal correctly. See **Subqueries & Set Operators** for the full explanation.

In execution plans, SQL Server shows these as *Left Semi Join* and *Left Anti Semi Join* operators. `NOT EXISTS` and `LEFT JOIN ... IS NULL` usually get similar plans; `NOT EXISTS` states the intent better.

## 8. ON vs WHERE with Outer Joins

For an outer join, the `ON` condition decides **which rows match**; unmatched rows from the preserved side are still kept. A `WHERE` condition runs **after** the join and removes rows, including the NULL-padded ones.

**Task: list every department, with its employees who earn more than 80,000.**

```sql
-- Condition in ON: all departments kept
SELECT d.Name AS Dept, e.Name, e.Salary
FROM Departments d
LEFT JOIN Employees e
       ON e.DeptId = d.DeptId
      AND e.Salary > 80000
ORDER BY d.DeptId, e.EmpId;
```

```text
Dept     Name   Salary
-------  -----  ---------
IT       Anita  150000.00
IT       Rohit  90000.00
HR       NULL   NULL
Finance  Neha   82000.00
Finance  Pooja  82000.00
Claims   NULL   NULL
Legal    NULL   NULL
```

```sql
-- Condition in WHERE: the LEFT JOIN silently becomes an INNER JOIN
SELECT d.Name AS Dept, e.Name, e.Salary
FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
WHERE e.Salary > 80000
ORDER BY d.DeptId, e.EmpId;
-- IT Anita | IT Rohit | Finance Neha | Finance Pooja   -> 4 rows
```

HR, Claims and Legal vanish because `NULL > 80000` is UNKNOWN in the `WHERE`.

| Condition on... | Put it in | Effect |
| --- | --- | --- |
| The optional (right) table, to restrict matches | `ON` | Keeps all left rows |
| The preserved (left) table, to restrict output | `WHERE` | Removes left rows |
| The optional table, in `WHERE` | (usually a bug) | Turns LEFT into INNER |
| `optional.Key IS NULL` | `WHERE` | Anti-join (intended) |

A condition on the **left** table inside `ON` does not filter the left table: `LEFT JOIN ... ON e.DeptId = d.DeptId AND d.City = 'Pune'` still returns all five departments; only Pune departments get employees attached.

## 9. Joining on Multiple Columns

When the relationship is defined by more than one column (composite key), join on all of them with `AND`. Missing one column multiplies rows.

```sql
-- Throwaway table: yearly budget per hospital (composite key HospitalId + Yr)
CREATE TABLE #HospitalBudget (
    HospitalId INT,
    Yr         INT,
    Budget     DECIMAL(12,2),
    PRIMARY KEY (HospitalId, Yr)
);
INSERT INTO #HospitalBudget VALUES
(1, 2025, 200000), (2, 2025, 100000), (3, 2024, 300000), (3, 2025, 50000);

SELECT h.Name, t.Yr, t.Claimed, b.Budget,
       CASE WHEN t.Claimed > b.Budget THEN 'Over' ELSE 'OK' END AS Verdict
FROM (
    SELECT HospitalId, YEAR(ClaimDate) AS Yr, SUM(Amount) AS Claimed
    FROM Claims
    GROUP BY HospitalId, YEAR(ClaimDate)
) AS t
JOIN #HospitalBudget b ON b.HospitalId = t.HospitalId
                      AND b.Yr         = t.Yr           -- both key columns
JOIN Hospitals h ON h.HospitalId = t.HospitalId
ORDER BY t.HospitalId, t.Yr;
```

```text
Name         Yr    Claimed    Budget     Verdict
-----------  ----  ---------  ---------  -------
City Care    2025  145000.00  200000.00  OK
Lifeline     2025  150000.00  100000.00  Over
Apollo Plus  2024  310000.00  300000.00  Over
```

Joining only on `HospitalId` would pair Apollo Plus 2024 with both of its budget rows (2024 and 2025) and give wrong totals.

**Joining on a non-key column** is also legal. Patients and hospitals in the same city:

```sql
SELECT pt.Name AS Patient, h.Name AS Hospital, pt.City
FROM Patients pt
JOIN Hospitals h ON h.City = pt.City
ORDER BY pt.City, pt.Name, h.Name;
-- Delhi: Arjun-Apollo Plus | Mumbai: Imran-Lifeline, Sunita-Lifeline
-- Pune: Kavya-City Care, Kavya-Sunrise, Ravi-City Care, Ravi-Sunrise      -> 7 rows
```

Pune has two patients and two hospitals, so it contributes 2 x 2 = 4 rows: a many-to-many join.

## 10. Non-Equi Joins

The `ON` condition does not have to be `=`. Any predicate works: `<`, `>`, `BETWEEN`, `<>`, `LIKE`.

**Range lookup: salary bands**

```sql
CREATE TABLE #SalaryBand (Band CHAR(1), MinSal DECIMAL(10,2), MaxSal DECIMAL(10,2));
INSERT INTO #SalaryBand VALUES
('A', 0, 50000), ('B', 50000, 80000), ('C', 80000, 120000), ('D', 120000, 99999999);

SELECT e.Name, e.Salary, b.Band
FROM Employees e
JOIN #SalaryBand b ON e.Salary >= b.MinSal AND e.Salary < b.MaxSal   -- half-open range
ORDER BY e.Salary DESC, e.EmpId;
```

```text
Name   Salary     Band
-----  ---------  ----
Anita  150000.00  D
Rohit  90000.00   C
Neha   82000.00   C
Pooja  82000.00   C
Amit   75000.00   B
Priya  60000.00   B
Kabir  55000.00   B
Meera  48000.00   A
Sahil  40000.00   A
```

Use `>= Min AND < Max` (half-open) so boundary values like 50,000 land in exactly one band. `BETWEEN` is inclusive on both ends and would match 50,000 to both A and B.

**Date ranges: claims inside the policy period**

```sql
SELECT c.ClaimId, p.PolicyNo, c.ClaimDate, p.StartDate, p.EndDate
FROM Claims c
JOIN Policies p ON p.PolicyId = c.PolicyId
               AND c.ClaimDate BETWEEN p.StartDate AND p.EndDate;
-- all 7 claims fall inside their policy period, so 7 rows
-- switch to "NOT BETWEEN" in WHERE to find invalid claims (0 rows here)
```

Non-equi joins cannot use hash joins and often produce many rows; make sure the ranges do not overlap and index the range columns.

## 11. Duplicate Row Multiplication (Join Fan-Out)

A join returns **one row per matching pair**. If a key appears 2 times on one side and 3 times on the other, you get 6 rows. Aggregating after such a join double-counts values from the "one" side.

```sql
-- Wrong: SumInsured is repeated once per claim
SELECT pt.Name, SUM(p.SumInsured) AS Insured, SUM(c.Amount) AS Claimed
FROM Patients pt
JOIN Policies p ON p.PatientId = pt.PatientId
JOIN Claims   c ON c.PolicyId  = p.PolicyId
GROUP BY pt.Name;
-- Ravi Kumar  1000000.00 (should be 500000)  165000.00
-- Arjun Mehta 2000000.00 (should be 1000000) 310000.00
```

Each of Ravi's 2 claims carries a copy of his policy row, so `SumInsured` is summed twice.

**Fix: aggregate the "many" side first, then join**

```sql
SELECT pt.Name, p.SumInsured, ISNULL(c.Claimed, 0) AS Claimed
FROM Patients pt
JOIN Policies p ON p.PatientId = pt.PatientId
LEFT JOIN (
    SELECT PolicyId, SUM(Amount) AS Claimed
    FROM Claims
    GROUP BY PolicyId
) AS c ON c.PolicyId = p.PolicyId
ORDER BY pt.PatientId;
```

```text
Name         SumInsured  Claimed
-----------  ----------  ---------
Ravi Kumar   500000.00   165000.00
Sunita Shah  300000.00   115000.00
Arjun Mehta  1000000.00  310000.00
Kavya Nair   200000.00   15000.00
```

**How to spot fan-out:** compare `COUNT(*)` before and after adding a join; know the cardinality (1:1, 1:N, N:M) of every join; be suspicious of `SELECT DISTINCT` added "to fix duplicates". Two independent one-to-many joins from the same parent (e.g. a patient's claims *and* a patient's phone numbers) always multiply: aggregate each separately.

## 12. CROSS APPLY and OUTER APPLY

`APPLY` runs a table expression (subquery or table-valued function) **once per row** of the left table, and the right side can reference the left row's columns. A normal join cannot do that.

| | Like | Left rows with no right rows |
| --- | --- | --- |
| `CROSS APPLY` | INNER JOIN | Dropped |
| `OUTER APPLY` | LEFT JOIN | Kept, right columns NULL |

**Top N per group: two highest-paid employees per department**

```sql
SELECT d.Name AS Dept, x.Name, x.Salary
FROM Departments d
OUTER APPLY (
    SELECT TOP (2) e.Name, e.Salary
    FROM Employees e
    WHERE e.DeptId = d.DeptId           -- references the outer row
    ORDER BY e.Salary DESC, e.EmpId
) AS x
ORDER BY d.DeptId, x.Salary DESC;
```

```text
Dept     Name   Salary
-------  -----  ---------
IT       Anita  150000.00
IT       Rohit  90000.00
HR       Priya  60000.00
Finance  Neha   82000.00
Finance  Pooja  82000.00
Claims   Kabir  55000.00
Claims   Meera  48000.00
Legal    NULL   NULL        <- only with OUTER APPLY; CROSS APPLY drops Legal
```

**Latest / largest related row: biggest claim per patient**

```sql
SELECT pt.Name, big.ClaimId, big.Amount
FROM Patients pt
OUTER APPLY (
    SELECT TOP (1) c.ClaimId, c.Amount
    FROM Policies p
    JOIN Claims c ON c.PolicyId = p.PolicyId
    WHERE p.PatientId = pt.PatientId
    ORDER BY c.Amount DESC
) AS big
ORDER BY pt.PatientId;
-- Ravi Kumar   1002  120000.00
-- Sunita Shah  1004   85000.00
-- Arjun Mehta  1005  250000.00
-- Kavya Nair   1007   15000.00
-- Imran Khan   NULL      NULL     (CROSS APPLY would drop him)
```

**Other uses**

- Call a table-valued function per row: `CROSS APPLY dbo.fn_GetClaims(p.PolicyId)`, `CROSS APPLY STRING_SPLIT(t.Tags, ',')`, `CROSS APPLY OPENJSON(t.Json)`.
- Define a computed alias once and reuse it: `CROSS APPLY (SELECT YEAR(c.ClaimDate) AS Yr) AS v`.
- Unpivot columns into rows with `CROSS APPLY (VALUES (...), (...))` (see **PIVOT, JSON & XML**).

Top N per group can also be done with `ROW_NUMBER()` (see **Window Functions**). APPLY with `TOP` is usually faster when the outer table is small and there is an index on the inner table's `(DeptId, Salary)`; `ROW_NUMBER` is usually better when scanning most of the table anyway.

## 13. Join Types Compared

| Join | Returns | Rows here (Employees ⋈ Departments) | Typical use |
| --- | --- | --- | --- |
| `INNER JOIN` | Matching rows only | 8 | Normal lookups |
| `LEFT JOIN` | All left + matches | 9 (Sahil kept) | Optional relationships, reports |
| `RIGHT JOIN` | All right + matches | 9 (Legal kept) | Rare; rewrite as LEFT |
| `FULL JOIN` | All rows from both | 10 | Reconciliation, compare lists |
| `CROSS JOIN` | Every combination | 45 | Grids, calendars, test data |
| Self join | Table with itself | 8 (INNER on manager) | Hierarchies, pairs |
| Semi-join (`EXISTS`) | Left rows with a match, once | 8 | "Has at least one" |
| Anti-join (`NOT EXISTS`) | Left rows with no match | 1 (Sahil) | "Has none" |
| `CROSS APPLY` | Per-row subquery, inner | depends | Top N per group, TVFs |
| `OUTER APPLY` | Per-row subquery, outer | depends | Same, keep all left rows |

**Physical join algorithms** (what the optimizer picks; you rarely choose them):

| Algorithm | Good when |
| --- | --- |
| Nested Loops | Small outer input, index on the inner side |
| Merge Join | Both inputs sorted on the join key |
| Hash Match | Large unsorted inputs, equality joins only |

You can force one with hints like `INNER HASH JOIN` or `OPTION (LOOP JOIN)`, but only as a last resort.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `JOIN` = `INNER JOIN`; `LEFT JOIN` = `LEFT OUTER JOIN`; `FULL JOIN` = `FULL OUTER JOIN`.
- NULL never matches anything in an equality join, not even another NULL.
- For outer joins, filters on the optional table belong in `ON`; putting them in `WHERE` turns the join into an INNER JOIN.
- After a LEFT JOIN, every later join that depends on the optional table should also be a LEFT JOIN.
- Test "no match" with the optional table's primary key: `WHERE b.Id IS NULL`.
- Use `EXISTS` for semi-joins (no duplicates) and `NOT EXISTS` for anti-joins (NULL-safe). Avoid `NOT IN` on nullable columns.
- Joins multiply rows by matches; aggregate the many side before joining to avoid double counting.
- Join on all columns of a composite key.
- Non-equi joins (`BETWEEN`, `<`) work; use half-open ranges to avoid boundary overlaps.
- `CROSS APPLY` / `OUTER APPLY` run a correlated table expression per row: top N per group, TVFs, `OPENJSON`, `STRING_SPLIT`.
- Always alias tables and prefix columns.

**Cheat sheet**

```sql
-- Basic joins
SELECT ... FROM A a JOIN B b       ON b.AId = a.Id;     -- inner
SELECT ... FROM A a LEFT JOIN B b  ON b.AId = a.Id;     -- all A
SELECT ... FROM A a RIGHT JOIN B b ON b.AId = a.Id;     -- all B
SELECT ... FROM A a FULL JOIN B b  ON b.AId = a.Id;     -- all both
SELECT ... FROM A a CROSS JOIN B b;                     -- |A| x |B|

-- Self join
SELECT e.Name, m.Name AS Manager
FROM Employees e LEFT JOIN Employees m ON m.EmpId = e.ManagerId;

-- Semi-join / anti-join
SELECT ... FROM A a WHERE EXISTS     (SELECT 1 FROM B b WHERE b.AId = a.Id);
SELECT ... FROM A a WHERE NOT EXISTS (SELECT 1 FROM B b WHERE b.AId = a.Id);
SELECT ... FROM A a LEFT JOIN B b ON b.AId = a.Id WHERE b.Id IS NULL;

-- Outer join filter on optional side: in ON
LEFT JOIN Employees e ON e.DeptId = d.DeptId AND e.Salary > 80000

-- Composite key / range
JOIN B b ON b.K1 = a.K1 AND b.K2 = a.K2
JOIN Bands b ON a.Val >= b.MinV AND a.Val < b.MaxV

-- Aggregate before joining (avoid fan-out)
LEFT JOIN (SELECT PolicyId, SUM(Amount) AS Total FROM Claims GROUP BY PolicyId) c
       ON c.PolicyId = p.PolicyId

-- Top N per group
SELECT d.Name, x.* FROM Departments d
OUTER APPLY (SELECT TOP (2) Name, Salary FROM Employees e
             WHERE e.DeptId = d.DeptId ORDER BY Salary DESC) x;
```

**Checklist**

- [ ] Predict row counts for INNER (8), LEFT (9), RIGHT (9), FULL (10) and CROSS (45) joins of Employees and Departments
- [ ] Write the employee → manager self join and keep Anita
- [ ] Join Claims → Policies → Patients → Hospitals
- [ ] Find Imran Khan and Sunrise with NOT EXISTS and with LEFT JOIN ... IS NULL
- [ ] Explain why `NOT IN (SELECT DeptId FROM Employees)` returns nothing
- [ ] Show the difference between a filter in ON and in WHERE for a LEFT JOIN
- [ ] Fix a SUM that double counts because of a one-to-many join
- [ ] Write a range (non-equi) join with half-open bounds
- [ ] Get the top 2 employees per department with OUTER APPLY

**Interview questions (short answers)**

1. **INNER vs LEFT JOIN?** INNER returns only matching rows; LEFT returns all rows from the left table, with NULLs for the right side where there is no match.
2. **What does FULL OUTER JOIN return?** All rows from both tables, matched where possible and NULL-padded where not.
3. **What is a CROSS JOIN?** The Cartesian product: every row of one table with every row of the other (m x n rows).
4. **What is a self join?** Joining a table to itself with two aliases, e.g. employees to their managers.
5. **Does NULL = NULL match in a join?** No. Comparisons with NULL are UNKNOWN, so NULL keys never match.
6. **Why does adding a WHERE condition turn my LEFT JOIN into an INNER JOIN?** The WHERE runs after the join and removes the NULL-padded rows; put conditions on the right table in the ON clause.
7. **How do you find rows in A with no match in B?** `NOT EXISTS`, or `LEFT JOIN ... WHERE B.Key IS NULL`, or `EXCEPT` on keys.
8. **Why is NOT IN dangerous?** If the subquery returns any NULL, `NOT IN` returns no rows at all.
9. **What is a semi-join?** Returning rows from A that have at least one match in B, without duplicating A rows; written with EXISTS or IN.
10. **Why might a join return more rows than expected?** One-to-many or many-to-many matches multiply rows; a missing join column can also cause it.
11. **What is a non-equi join?** A join whose condition is not equality, e.g. a salary between a band's min and max.
12. **CROSS APPLY vs INNER JOIN?** APPLY evaluates the right side per left row and can reference left columns (e.g. TOP N per row, table-valued functions); a join cannot.
13. **CROSS APPLY vs OUTER APPLY?** CROSS APPLY drops left rows with no result; OUTER APPLY keeps them with NULLs.
14. **Does join order matter?** Not for the result of INNER joins (the optimizer reorders them); for outer joins it changes the meaning.
15. **Name the physical join operators.** Nested Loops, Merge Join and Hash Match.
