# SQL Interview Questions & Practice Queries

A revision page for SQL Server interviews: short answers to the most common concept questions, then classic practice problems solved against the `TechNotesDb` data from the **Sample Database** page, each with the expected result.

## 1. Concept Questions

1. **What is a primary key?** A column (or set of columns) that uniquely identifies each row; it can't be NULL and there's only one per table. SQL Server creates a clustered index for it by default.
2. **Primary key vs unique key?** Both enforce uniqueness. A table has one primary key (no NULLs) but can have many unique constraints, and a unique constraint allows one NULL. The PK is clustered by default; unique is nonclustered by default.
3. **What is a foreign key?** A column that references a primary/unique key in another (or the same) table, enforcing referential integrity: `Claims.PolicyId` must exist in `Policies`.
4. **What is a composite key?** A key made of two or more columns, e.g. `(OrderId, LineNo)`.
5. **Natural vs surrogate key?** A natural key has business meaning (`PolicyNo`); a surrogate key is a meaningless generated value (`IDENTITY`, `SEQUENCE`, GUID). Surrogates are stable and narrow, so they're usually the PK, with a unique constraint on the natural key.
6. **What is a candidate key?** Any minimal set of columns that could uniquely identify a row; one is chosen as the primary key, the others are alternate keys.
7. **INNER vs LEFT vs RIGHT vs FULL JOIN?** INNER returns matching rows only; LEFT keeps all left rows (NULLs where no match); RIGHT keeps all right rows; FULL keeps all rows from both sides.
8. **What is a CROSS JOIN?** Every combination of rows (Cartesian product): 5 departments x 4 hospitals = 20 rows.
9. **What is a self join?** Joining a table to itself, e.g. `Employees e JOIN Employees m ON e.ManagerId = m.EmpId` to get each employee's manager.
10. **CROSS APPLY vs OUTER APPLY?** APPLY runs a table expression per outer row (like a correlated join). CROSS APPLY drops outer rows with no result (like INNER); OUTER APPLY keeps them with NULLs (like LEFT).
11. **What is normalization?** Organising tables to remove redundancy and update anomalies by splitting data into related tables.
12. **1NF, 2NF, 3NF?** 1NF: atomic values, no repeating groups. 2NF: 1NF and no non-key column depends on only part of a composite key. 3NF: 2NF and no non-key column depends on another non-key column (no transitive dependency).
13. **What is BCNF?** A stricter 3NF: every determinant must be a candidate key.
14. **What is denormalization?** Deliberately adding redundancy (e.g. storing a total) to speed up reads, accepting extra work to keep it consistent.
15. **DELETE vs TRUNCATE vs DROP?** DELETE removes chosen rows (WHERE allowed), fully logged, fires triggers. TRUNCATE removes all rows by deallocating pages, minimally logged, resets IDENTITY, no triggers, not allowed when referenced by a FK. DROP removes the table itself. All three can be rolled back inside a transaction in SQL Server.
16. **WHERE vs HAVING?** WHERE filters rows before grouping; HAVING filters groups after GROUP BY and can use aggregates.
17. **Logical order of query processing?** FROM/JOIN, WHERE, GROUP BY, HAVING, SELECT, DISTINCT, ORDER BY, TOP/OFFSET. That's why a SELECT alias can be used in ORDER BY but not in WHERE.
18. **UNION vs UNION ALL?** UNION removes duplicates (extra sort/hash work); UNION ALL keeps all rows and is faster. Use UNION ALL unless you need de-duplication.
19. **INTERSECT and EXCEPT?** INTERSECT returns rows present in both queries; EXCEPT returns rows in the first not in the second. Both remove duplicates.
20. **COUNT(*) vs COUNT(column) vs COUNT(DISTINCT column)?** COUNT(*) counts rows; COUNT(col) skips NULLs; COUNT(DISTINCT col) counts distinct non-NULL values. `COUNT(Email)` on Employees is 8, `COUNT(*)` is 9.
21. **How do NULLs behave?** NULL means unknown: `NULL = NULL` is unknown (not true), so use `IS NULL`. Aggregates ignore NULLs. `NOT IN` with a NULL in the list returns no rows.
22. **ISNULL vs COALESCE?** ISNULL takes two arguments and returns the first argument's type; COALESCE takes many, is ANSI standard, and returns the highest-precedence type.
23. **Stored procedure vs function?** Procedures can modify data, use transactions and TRY/CATCH, return multiple result sets and output parameters, and are called with EXEC. Functions must return a value or table, can't change database state, and can be used inside SELECT/WHERE/JOIN.
24. **Scalar vs inline table-valued vs multi-statement TVF?** Scalar returns one value (historically slow per row; SQL Server 2019 can inline some). Inline TVF is a single SELECT, expanded like a view (fast). Multi-statement TVF fills a table variable (poor estimates, slower).
25. **What is a view?** A stored SELECT that acts like a virtual table; used for simplicity and security. An indexed view materialises the result with a unique clustered index.
26. **Can you update through a view?** Yes, if the change affects only one base table and the view has no aggregates, DISTINCT, GROUP BY etc.; `WITH CHECK OPTION` prevents changes that would make rows vanish from the view.
27. **What is a trigger?** Code that runs automatically on INSERT/UPDATE/DELETE (DML) or on DDL/logon events. AFTER triggers run after the change; INSTEAD OF replace it. They use the `inserted` and `deleted` pseudo-tables and fire once per statement, not per row.
28. **What is a transaction and ACID?** An all-or-nothing unit of work. Atomicity, Consistency, Isolation, Durability.
29. **What does @@TRANCOUNT do with nested transactions?** Each BEGIN TRAN adds 1, inner COMMITs only subtract 1, and ROLLBACK undoes everything and sets it to 0.
30. **What are the isolation levels?** READ UNCOMMITTED, READ COMMITTED (default), REPEATABLE READ, SERIALIZABLE, SNAPSHOT, plus the READ COMMITTED SNAPSHOT database option.
31. **What is a deadlock?** Two sessions each hold a lock the other needs. SQL Server kills one (error 1205) and rolls it back.
32. **Clustered vs nonclustered index?** A clustered index sorts and stores the table's rows in key order (one per table). A nonclustered index is a separate structure with key columns and a row locator pointing to the data (up to 999 per table).
33. **What is a covering index?** A nonclustered index that contains every column a query needs (keys + `INCLUDE` columns), so no key lookup is needed.
34. **Index seek vs scan vs key lookup?** Seek navigates the B-tree to the needed rows; scan reads the whole index; key lookup fetches missing columns from the clustered index for each row found in a nonclustered index.
35. **What makes a query non-SARGable?** Wrapping the column in a function or expression (`YEAR(ClaimDate) = 2025`, `Salary * 2 > 100000`), leading wildcards (`LIKE '%x'`) or implicit conversions, which prevent index seeks. Rewrite as ranges: `ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01'`.
36. **Downsides of indexes?** Slower INSERT/UPDATE/DELETE, more storage, more maintenance. Index for the queries you actually run.
37. **CTE vs temp table vs table variable?** A CTE is a named query for one statement (not stored, can be recursive). A temp table (`#t`) is stored in tempdb, has statistics and indexes, and lasts for the session. A table variable (`@t`) is scoped to the batch, has limited statistics (better since 2019's deferred compilation), and isn't affected by rollback.
38. **What is a recursive CTE?** A CTE with an anchor query UNION ALL a recursive part that references the CTE; used for hierarchies. Default limit is 100 levels (`OPTION (MAXRECURSION n)`).
39. **ROW_NUMBER vs RANK vs DENSE_RANK?** For Neha and Pooja (both 82000): ROW_NUMBER gives 3, 4; RANK gives 3, 3 then skips to 5; DENSE_RANK gives 3, 3 then 4.
40. **What are window functions?** Functions computed over a set of rows related to the current row (`OVER (PARTITION BY ... ORDER BY ...)`) without collapsing rows like GROUP BY: rankings, running totals, LAG/LEAD.
41. **CHAR vs VARCHAR vs NVARCHAR?** CHAR is fixed length (padded); VARCHAR is variable length; NVARCHAR stores Unicode (UTF-16, 2 bytes per character for most text). Use NVARCHAR for international text, or VARCHAR with a UTF-8 collation in SQL Server 2019+.
42. **DATETIME vs DATETIME2?** DATETIME2 has a larger range, precision up to 100 ns and configurable storage; DATETIME is rounded to about 3 ms. Prefer DATETIME2 (or DATE when no time is needed).
43. **What is an IDENTITY column?** An auto-incrementing number generated on insert. Values aren't reused after rollbacks or deletes, so gaps happen. `SCOPE_IDENTITY()` returns the last value in the current scope.
44. **What is a SEQUENCE?** A schema object that generates numbers independently of any table (`NEXT VALUE FOR`), shareable across tables.
45. **What is SQL injection and how do you prevent it?** User input concatenated into SQL that changes its meaning. Prevent with parameters (`sp_executesql`, `SqlParameter`), whitelisting identifiers, and least privilege.
46. **What is the execution plan?** The steps SQL Server chose to run a query (seeks, scans, joins, sorts). The estimated plan comes from statistics; the actual plan shows real row counts. Plans are cached and reused.
47. **What is parameter sniffing?** SQL Server builds a plan using the first parameter values it sees and reuses it; if later values have very different row counts, performance can suffer. Fixes include `OPTION (RECOMPILE)`, `OPTIMIZE FOR`, or Query Store plan forcing.
48. **What are statistics?** Histograms of column value distribution that the optimizer uses to estimate row counts and choose plans. Out-of-date statistics cause bad plans.
49. **What is a schema?** A namespace that groups objects (`dbo.Claims`, `reporting.vClaims`) and is a unit for permissions.
50. **OLTP vs OLAP?** OLTP handles many small, concurrent transactions (normalised, short queries); OLAP handles large analytical queries (denormalised star schemas, columnstore indexes).

## 2. Practice Queries

All results are for the unmodified seed data. Salaries sorted from high to low are: Anita 150000, Rohit 90000, Neha 82000, Pooja 82000, Amit 75000, Priya 60000, Kabir 55000, Meera 48000, Sahil 40000.

### 1. Second highest salary

Find the second highest salary.

```sql
-- a) Subquery with MAX
SELECT MAX(Salary) AS SecondHighest
FROM   Employees
WHERE  Salary < (SELECT MAX(Salary) FROM Employees);

-- b) DISTINCT + OFFSET/FETCH (SQL Server 2012+)
SELECT DISTINCT Salary
FROM   Employees
ORDER BY Salary DESC
OFFSET 1 ROWS FETCH NEXT 1 ROWS ONLY;

-- c) TOP inside TOP
SELECT TOP (1) Salary
FROM  (SELECT DISTINCT TOP (2) Salary FROM Employees ORDER BY Salary DESC) AS t
ORDER BY Salary ASC;

-- d) DENSE_RANK (also returns who earns it)
SELECT Name, Salary
FROM  (SELECT Name, Salary, DENSE_RANK() OVER (ORDER BY Salary DESC) AS dr FROM Employees) AS r
WHERE  dr = 2;
```

**Result:** `90000` (Rohit) from every method.

### 2. Nth highest salary (and why ties matter)

Find the 3rd and 4th highest salaries.

```sql
DECLARE @N INT = 3;

-- DENSE_RANK: Nth highest DISTINCT salary
SELECT Name, Salary
FROM  (SELECT Name, Salary, DENSE_RANK() OVER (ORDER BY Salary DESC) AS dr FROM Employees) AS r
WHERE  dr = @N;

-- Correlated subquery: N-1 distinct salaries are higher
SELECT DISTINCT Salary
FROM   Employees e1
WHERE  @N - 1 = (SELECT COUNT(DISTINCT e2.Salary) FROM Employees e2 WHERE e2.Salary > e1.Salary);

-- OFFSET on distinct salaries
SELECT DISTINCT Salary FROM Employees ORDER BY Salary DESC
OFFSET @N - 1 ROWS FETCH NEXT 1 ROWS ONLY;
```

**How the ranking functions see the Neha/Pooja tie**

| Name | Salary | ROW_NUMBER | RANK | DENSE_RANK |
| --- | --- | --- | --- | --- |
| Anita | 150000 | 1 | 1 | 1 |
| Rohit | 90000 | 2 | 2 | 2 |
| Neha | 82000 | 3 | 3 | 3 |
| Pooja | 82000 | 4 | 3 | 3 |
| Amit | 75000 | 5 | 5 | 4 |
| Priya | 60000 | 6 | 6 | 5 |

(ROW_NUMBER ordered by `Salary DESC, EmpId`.)

**Result:**

- N = 3 with DENSE_RANK: Neha 82000 **and** Pooja 82000. The other two methods return `82000`.
- N = 4: DENSE_RANK returns Amit 75000; RANK = 4 returns **no rows**; ROW_NUMBER = 4 returns Pooja 82000 (a duplicate value, usually not what the interviewer wants).

Clarify in an interview: "Nth highest **distinct** salary" means DENSE_RANK.

### 3. Top N earners with ties

Return the top 3 earners, including anyone tied with the 3rd.

```sql
SELECT TOP (3) WITH TIES Name, Salary
FROM   Employees
ORDER BY Salary DESC;
```

**Result:** 4 rows: Anita 150000, Rohit 90000, Neha 82000, Pooja 82000. Without `WITH TIES` you'd get 3 rows and an arbitrary choice between Neha and Pooja.

### 4. Employees earning more than their manager

```sql
SELECT e.Name AS Employee, e.Salary, m.Name AS Manager, m.Salary AS ManagerSalary
FROM   Employees e
JOIN   Employees m ON m.EmpId = e.ManagerId
WHERE  e.Salary > m.Salary;
```

**Result:** **no rows.** The closest case is Pooja (82000), whose manager Neha also earns 82000. Changing the condition to `e.Salary >= m.Salary` returns `Pooja 82000 Neha 82000`. Anita has no manager, so the inner join excludes her.

### 5. Department-wise highest salary

Show each department's highest salary and who earns it.

```sql
-- Just the value per department
SELECT d.Name AS Dept, MAX(e.Salary) AS MaxSalary
FROM   Departments d
JOIN   Employees e ON e.DeptId = d.DeptId
GROUP BY d.Name
ORDER BY d.Name;

-- Who earns it (ties included)
WITH r AS (
    SELECT d.Name AS Dept, e.Name, e.Salary,
           RANK() OVER (PARTITION BY e.DeptId ORDER BY e.Salary DESC) AS rnk
    FROM   Employees e
    JOIN   Departments d ON d.DeptId = e.DeptId
)
SELECT Dept, Name, Salary FROM r WHERE rnk = 1 ORDER BY Dept, Name;
```

**Result**

```text
Dept     MaxSalary          Dept     Name   Salary
Claims   55000              Claims   Kabir  55000
Finance  82000              Finance  Neha   82000
HR       60000              Finance  Pooja  82000
IT       150000             HR       Priya  60000
                            IT       Anita  150000
```

Legal (no employees) and Sahil (no department) don't appear because of the inner join.

### 6. Second highest salary in each department

```sql
WITH r AS (
    SELECT d.Name AS Dept, e.Name, e.Salary,
           DENSE_RANK() OVER (PARTITION BY e.DeptId ORDER BY e.Salary DESC) AS dr
    FROM   Employees e
    JOIN   Departments d ON d.DeptId = e.DeptId
)
SELECT Dept, Name, Salary FROM r WHERE dr = 2 ORDER BY Dept;
```

**Result:** `Claims Meera 48000` and `IT Rohit 90000`. Finance has no second distinct salary (Neha and Pooja are both rank 1); HR has one employee.

### 7. Employees earning above their department's average

```sql
SELECT e.Name, e.DeptId, e.Salary
FROM   Employees e
WHERE  e.Salary > (SELECT AVG(e2.Salary) FROM Employees e2 WHERE e2.DeptId = e.DeptId);

-- Window-function version
SELECT Name, DeptId, Salary
FROM  (SELECT Name, DeptId, Salary, AVG(Salary) OVER (PARTITION BY DeptId) AS DeptAvg FROM Employees) t
WHERE  Salary > DeptAvg;
```

**Result:** Anita 150000 (IT average 105000) and Kabir 55000 (Claims average 51500). Finance's average is exactly 82000, so nobody there is above it. The window version also puts Sahil alone in a NULL partition (average 40000, not above).

### 8. Department with the highest total salary

```sql
SELECT TOP (1) WITH TIES d.Name, SUM(e.Salary) AS TotalSalary
FROM   Departments d
JOIN   Employees e ON e.DeptId = d.DeptId
GROUP BY d.Name
ORDER BY TotalSalary DESC;
```

**Result:** `IT 315000` (150000 + 90000 + 75000). The others: Finance 164000, Claims 103000, HR 60000.

### 9. Departments with no employees

```sql
-- LEFT JOIN anti-join
SELECT d.Name
FROM   Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
WHERE  e.EmpId IS NULL;

-- NOT EXISTS (usually the clearest)
SELECT d.Name FROM Departments d
WHERE NOT EXISTS (SELECT 1 FROM Employees e WHERE e.DeptId = d.DeptId);
```

**Result:** `Legal`.

**Trap:** `WHERE d.DeptId NOT IN (SELECT DeptId FROM Employees)` returns **no rows**, because Sahil's `DeptId` is NULL and `NOT IN` against a list containing NULL is never true. Add `WHERE DeptId IS NOT NULL` inside, or use `NOT EXISTS`.

### 10. Employees with no department

```sql
SELECT e.Name
FROM   Employees e
LEFT JOIN Departments d ON d.DeptId = e.DeptId
WHERE  d.DeptId IS NULL;            -- or simply WHERE e.DeptId IS NULL
```

**Result:** `Sahil`.

### 11. Patients with no policy, hospitals with no claims

```sql
SELECT p.Name
FROM   Patients p
WHERE  NOT EXISTS (SELECT 1 FROM Policies po WHERE po.PatientId = p.PatientId);

SELECT h.Name
FROM   Hospitals h
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
WHERE  c.ClaimId IS NULL;

-- EXCEPT version (set based, compares values)
SELECT PatientId FROM Patients
EXCEPT
SELECT PatientId FROM Policies;
```

**Result:** `Imran Khan` (PatientId 105); `Sunrise`.

### 12. Find duplicate rows

An import file loaded some patients more than once. Find the duplicates.

```sql
CREATE TABLE #PatientImport (RowId INT IDENTITY(1,1), Name VARCHAR(50), City VARCHAR(50));
INSERT INTO #PatientImport (Name, City) VALUES
('Ravi Kumar', 'Pune'), ('Sunita Shah', 'Mumbai'), ('Ravi Kumar', 'Pune'),
('Arjun Mehta', 'Delhi'), ('Sunita Shah', 'Mumbai'), ('Ravi Kumar', 'Pune'),
('Kavya Nair', 'Pune');
-- RowIds: 1 Ravi, 2 Sunita, 3 Ravi, 4 Arjun, 5 Sunita, 6 Ravi, 7 Kavya

SELECT Name, City, COUNT(*) AS Copies
FROM   #PatientImport
GROUP BY Name, City
HAVING COUNT(*) > 1
ORDER BY Copies DESC;
```

**Result:** `Ravi Kumar Pune 3` and `Sunita Shah Mumbai 2`.

To list every duplicate row with its RowId, use `COUNT(*) OVER (PARTITION BY Name, City) > 1`: rows 1, 2, 3, 5, 6.

### 13. Delete duplicates, keeping one copy

```sql
WITH d AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY Name, City ORDER BY RowId) AS rn
    FROM   #PatientImport
)
DELETE FROM d WHERE rn > 1;            -- (3 rows affected): RowIds 3, 5, 6

SELECT RowId, Name, City FROM #PatientImport ORDER BY RowId;
-- 1 Ravi Kumar  Pune
-- 2 Sunita Shah Mumbai
-- 4 Arjun Mehta Delhi
-- 7 Kavya Nair  Pune
```

Deleting through a CTE deletes from the underlying table. The ROW_NUMBER trick works even when the table has no unique id at all. Alternative with an id: `DELETE a FROM #PatientImport a JOIN #PatientImport b ON a.Name = b.Name AND a.City = b.City AND a.RowId > b.RowId;`

### 14. Running total of claims by date

```sql
SELECT ClaimId, ClaimDate, Amount,
       SUM(Amount) OVER (ORDER BY ClaimDate, ClaimId
                         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS RunningTotal
FROM   Claims
ORDER BY ClaimDate;
```

**Result**

| ClaimId | ClaimDate | Amount | RunningTotal |
| --- | --- | --- | --- |
| 1005 | 2024-03-20 | 250000 | 250000 |
| 1006 | 2024-08-11 | 60000 | 310000 |
| 1001 | 2025-05-10 | 45000 | 355000 |
| 1003 | 2025-07-15 | 30000 | 385000 |
| 1002 | 2025-09-02 | 120000 | 505000 |
| 1007 | 2025-11-05 | 15000 | 520000 |
| 1004 | 2025-12-01 | 85000 | 605000 |

Always say `ROWS`: the default frame with ORDER BY is `RANGE`, which lumps rows with the same date together and is slower. Add `PARTITION BY PolicyId` for a running total per policy. Pre-2012 alternative: a correlated subquery `(SELECT SUM(Amount) FROM Claims c2 WHERE c2.ClaimDate <= c.ClaimDate)`.

### 15. Days between consecutive claims on each policy

```sql
SELECT PolicyId, ClaimId, ClaimDate,
       LAG(ClaimDate) OVER (PARTITION BY PolicyId ORDER BY ClaimDate) AS PrevClaimDate,
       DATEDIFF(DAY, LAG(ClaimDate) OVER (PARTITION BY PolicyId ORDER BY ClaimDate), ClaimDate) AS DaysSincePrev
FROM   Claims
ORDER BY PolicyId, ClaimDate;
```

**Result**

| PolicyId | ClaimId | ClaimDate | PrevClaimDate | DaysSincePrev |
| --- | --- | --- | --- | --- |
| 1 | 1001 | 2025-05-10 | NULL | NULL |
| 1 | 1002 | 2025-09-02 | 2025-05-10 | 115 |
| 2 | 1003 | 2025-07-15 | NULL | NULL |
| 2 | 1004 | 2025-12-01 | 2025-07-15 | 139 |
| 3 | 1005 | 2024-03-20 | NULL | NULL |
| 3 | 1006 | 2024-08-11 | 2024-03-20 | 144 |
| 4 | 1007 | 2025-11-05 | NULL | NULL |

### 16. Top claim per hospital

```sql
WITH r AS (
    SELECT h.Name AS Hospital, c.ClaimId, c.Amount,
           ROW_NUMBER() OVER (PARTITION BY c.HospitalId ORDER BY c.Amount DESC) AS rn
    FROM   Claims c
    JOIN   Hospitals h ON h.HospitalId = c.HospitalId
)
SELECT Hospital, ClaimId, Amount FROM r WHERE rn = 1 ORDER BY Hospital;

-- CROSS APPLY version (good when there's an index on Claims(HospitalId, Amount))
SELECT h.Name, t.ClaimId, t.Amount
FROM   Hospitals h
CROSS APPLY (SELECT TOP (1) c.ClaimId, c.Amount
             FROM Claims c WHERE c.HospitalId = h.HospitalId
             ORDER BY c.Amount DESC) AS t;
```

**Result:** Apollo Plus 1005 250000; City Care 1004 85000; Lifeline 1002 120000. Sunrise has no claims; `OUTER APPLY` would show it with NULLs. Use `RANK` instead of `ROW_NUMBER` if tied top claims should all be returned.

### 17. Month-wise and year-wise claim totals

```sql
SELECT YEAR(ClaimDate) AS Yr, MONTH(ClaimDate) AS Mon,
       COUNT(*) AS Claims, SUM(Amount) AS Total
FROM   Claims
GROUP BY YEAR(ClaimDate), MONTH(ClaimDate)
ORDER BY Yr, Mon;

-- SQL Server 2022: DATETRUNC gives the first day of the month
SELECT DATETRUNC(MONTH, ClaimDate) AS MonthStart, SUM(Amount) AS Total
FROM   Claims GROUP BY DATETRUNC(MONTH, ClaimDate) ORDER BY MonthStart;

-- Per year with a grand total row
SELECT ISNULL(CAST(YEAR(ClaimDate) AS VARCHAR(4)), 'Total') AS Yr, COUNT(*) AS Claims, SUM(Amount) AS Total
FROM   Claims
GROUP BY ROLLUP (YEAR(ClaimDate));
```

**Result**

```text
Yr    Mon  Claims  Total          Yr     Claims  Total
2024  3    1       250000         2024   2       310000
2024  8    1       60000          2025   5       295000
2025  5    1       45000          Total  7       605000
2025  7    1       30000
2025  9    1       120000
2025  11   1       15000
2025  12   1       85000
```

Months with no claims don't appear. To show them with 0, LEFT JOIN from a calendar table (or a generated month list) to the claims.

### 18. Claims above the average amount

```sql
SELECT ClaimId, Amount
FROM   Claims
WHERE  Amount > (SELECT AVG(Amount) FROM Claims)
ORDER BY Amount DESC;
```

**Result:** the average is 605000 / 7 = 86428.57, so `1005 250000` and `1002 120000`. (Claim 1004 at 85000 is just below.)

### 19. Each hospital's share of total claimed

```sql
SELECT h.Name,
       SUM(c.Amount) AS Claimed,
       CAST(100.0 * SUM(c.Amount) / SUM(SUM(c.Amount)) OVER () AS DECIMAL(5,2)) AS PctOfTotal
FROM   Claims c
JOIN   Hospitals h ON h.HospitalId = c.HospitalId
GROUP BY h.Name
ORDER BY Claimed DESC;
```

**Result:** Apollo Plus 310000 51.24; Lifeline 150000 24.79; City Care 145000 23.97. `SUM(SUM(...)) OVER ()` is a window over the grouped result: the grand total 605000.

### 20. Claimed vs approved per patient (including patients with nothing)

```sql
SELECT p.Name,
       COUNT(c.ClaimId)                AS Claims,
       ISNULL(SUM(c.Amount), 0)        AS Claimed,
       ISNULL(SUM(c.ApprovedAmount), 0) AS Approved
FROM   Patients p
LEFT JOIN Policies po ON po.PatientId = p.PatientId
LEFT JOIN Claims   c  ON c.PolicyId   = po.PolicyId
GROUP BY p.Name
ORDER BY Claimed DESC;
```

**Result**

| Name | Claims | Claimed | Approved |
| --- | --- | --- | --- |
| Arjun Mehta | 2 | 310000 | 290000 |
| Ravi Kumar | 2 | 165000 | 40000 |
| Sunita Shah | 2 | 115000 | 30000 |
| Kavya Nair | 1 | 15000 | 0 |
| Imran Khan | 0 | 0 | 0 |

Note `COUNT(c.ClaimId)`, not `COUNT(*)`, so Imran shows 0 instead of 1. Ravi's pending claim (NULL approved) is ignored by `SUM`.

### 21. Count by status, and pivot by hospital

```sql
SELECT Status, COUNT(*) AS Claims
FROM   Claims
GROUP BY Status
ORDER BY Claims DESC, Status;
-- Settled 3 | Pending 2 | Approved 1 | Rejected 1

-- Conditional aggregation (works everywhere; LEFT JOIN keeps Sunrise)
SELECT h.Name AS Hospital,
       COUNT(CASE WHEN c.Status = 'Pending'  THEN 1 END) AS Pending,
       COUNT(CASE WHEN c.Status = 'Approved' THEN 1 END) AS Approved,
       COUNT(CASE WHEN c.Status = 'Rejected' THEN 1 END) AS Rejected,
       COUNT(CASE WHEN c.Status = 'Settled'  THEN 1 END) AS Settled
FROM   Hospitals h
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
GROUP BY h.Name
ORDER BY h.Name;

-- PIVOT operator
SELECT Hospital, [Pending], [Approved], [Rejected], [Settled]
FROM  (SELECT h.Name AS Hospital, c.Status, c.ClaimId
       FROM Claims c JOIN Hospitals h ON h.HospitalId = c.HospitalId) AS src
PIVOT (COUNT(ClaimId) FOR Status IN ([Pending], [Approved], [Rejected], [Settled])) AS p
ORDER BY Hospital;
```

**Result**

| Hospital | Pending | Approved | Rejected | Settled |
| --- | --- | --- | --- | --- |
| Apollo Plus | 0 | 0 | 0 | 2 |
| City Care | 1 | 0 | 1 | 1 |
| Lifeline | 1 | 1 | 0 | 0 |
| Sunrise | 0 | 0 | 0 | 0 |

The PIVOT version returns only the first three rows because its source uses an inner join. PIVOT needs the column list hard-coded; for unknown values build it with dynamic SQL (`STRING_AGG(QUOTENAME(Status), ',')`).

### 22. Employee hierarchy with level and path

```sql
WITH Org AS (
    SELECT EmpId, Name, ManagerId, 1 AS Lvl, CAST(Name AS VARCHAR(500)) AS Path
    FROM   Employees
    WHERE  ManagerId IS NULL                                   -- anchor: Anita
    UNION ALL
    SELECT e.EmpId, e.Name, e.ManagerId, o.Lvl + 1,
           CAST(o.Path + ' > ' + e.Name AS VARCHAR(500))
    FROM   Employees e
    JOIN   Org o ON e.ManagerId = o.EmpId                       -- recursive part
)
SELECT Lvl, REPLICATE('    ', Lvl - 1) + Name AS Employee, Path
FROM   Org
ORDER BY Path;
```

**Result**

```text
Lvl  Employee        Path
1    Anita           Anita
2        Kabir       Anita > Kabir
3            Meera   Anita > Kabir > Meera
2        Neha        Anita > Neha
3            Pooja   Anita > Neha > Pooja
2        Priya       Anita > Priya
2        Rohit       Anita > Rohit
3            Amit    Anita > Rohit > Amit
2        Sahil       Anita > Sahil
```

Level counts: 1 at level 1, 5 at level 2, 3 at level 3. For "all reports under Rohit", change the anchor to `WHERE EmpId = 2`.

### 23. Swap / flip values

Flip every patient's gender code, and swap two columns, in single statements.

```sql
BEGIN TRAN;
UPDATE Patients
SET    Gender = CASE Gender WHEN 'M' THEN 'F' WHEN 'F' THEN 'M' END;
SELECT PatientId, Gender FROM Patients;   -- 101 F, 102 M, 103 F, 104 M, 105 F
ROLLBACK;                                 -- keep the sample data intact

-- Swapping two columns needs no temp variable: the right-hand sides use the OLD values
CREATE TABLE #Route (Id INT, FromCity VARCHAR(20), ToCity VARCHAR(20));
INSERT INTO #Route VALUES (1, 'Pune', 'Mumbai'), (2, 'Delhi', 'Pune');
UPDATE #Route SET FromCity = ToCity, ToCity = FromCity;
SELECT * FROM #Route;                     -- 1 Mumbai Pune | 2 Pune Delhi
```

The two-step version (`UPDATE ... SET Gender='F' WHERE Gender='M'` then the reverse) is the classic wrong answer: the second step flips everything back.

### 24. Gaps and islands in a number sequence

Find missing claim numbers (gaps) and continuous ranges (islands).

```sql
CREATE TABLE #Nums (N INT PRIMARY KEY);
INSERT INTO #Nums VALUES (1),(2),(3),(5),(6),(9),(10),(11),(12),(15);

-- Gaps: compare each number with the next one
SELECT N + 1 AS GapStart, NextN - 1 AS GapEnd
FROM  (SELECT N, LEAD(N) OVER (ORDER BY N) AS NextN FROM #Nums) t
WHERE  NextN - N > 1;

-- Islands: N - ROW_NUMBER() is constant within a run of consecutive numbers
SELECT MIN(N) AS IslandStart, MAX(N) AS IslandEnd, COUNT(*) AS Length
FROM  (SELECT N, N - ROW_NUMBER() OVER (ORDER BY N) AS grp FROM #Nums) t
GROUP BY grp
ORDER BY IslandStart;
```

**Result**

```text
GapStart GapEnd        IslandStart IslandEnd Length
4        4             1           3         3
7        8             5           6         2
13       14            9           12        4
                       15          15        1
```

How `grp` works: for 1,2,3 the row numbers are 1,2,3 so `N - rn` is 0; for 5,6 it's 1; for 9-12 it's 3; for 15 it's 5.

### 25. Consecutive login days

Find employees who logged in on 3 or more consecutive days.

```sql
CREATE TABLE #Logins (EmpId INT, LoginDate DATE);
INSERT INTO #Logins VALUES
(2, '2025-12-01'), (2, '2025-12-02'), (2, '2025-12-03'), (2, '2025-12-05'),
(3, '2025-12-01'), (3, '2025-12-03'), (3, '2025-12-04'),
(5, '2025-12-02'), (5, '2025-12-03'), (5, '2025-12-04'), (5, '2025-12-05');

WITH g AS (
    SELECT EmpId, LoginDate,
           DATEADD(DAY, -ROW_NUMBER() OVER (PARTITION BY EmpId ORDER BY LoginDate), LoginDate) AS grp
    FROM   (SELECT DISTINCT EmpId, LoginDate FROM #Logins) d
)
SELECT e.Name, MIN(g.LoginDate) AS StreakStart, MAX(g.LoginDate) AS StreakEnd, COUNT(*) AS Days
FROM   g
JOIN   Employees e ON e.EmpId = g.EmpId
GROUP BY e.Name, g.EmpId, g.grp
HAVING COUNT(*) >= 3
ORDER BY e.Name;
```

**Result:** `Neha 2025-12-02 2025-12-05 4` and `Rohit 2025-12-01 2025-12-03 3`. Amit's best streak is 2 days (Dec 3-4). Same islands trick as above, using dates: subtracting the row number from consecutive dates gives the same anchor date.

### 26. Odd rows, even rows, every nth row

Tables have no inherent order, so number the rows first.

```sql
WITH n AS (SELECT EmpId, Name, ROW_NUMBER() OVER (ORDER BY EmpId) AS rn FROM Employees)
SELECT EmpId, Name FROM n WHERE rn % 2 = 1;     -- odd rows
-- 1 Anita, 3 Amit, 5 Neha, 7 Meera, 9 Pooja

-- even rows: rn % 2 = 0  ->  2 Rohit, 4 Priya, 6 Kabir, 8 Sahil
-- every 3rd row: rn % 3 = 0  ->  3 Amit, 6 Kabir, 9 Pooja
```

Using `EmpId % 2` directly only works while ids have no gaps; ROW_NUMBER always works. `NTILE(3) OVER (ORDER BY EmpId)` is the related trick for splitting rows into equal buckets.

### 27. Median salary

```sql
SELECT DISTINCT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Salary) OVER () AS MedianSalary
FROM   Employees;

-- Per department
SELECT DISTINCT DeptId,
       PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY Salary) OVER (PARTITION BY DeptId) AS Median
FROM   Employees;
```

**Result:** `75000` (the 5th of 9 sorted salaries; the average is 75777.78). Per department: NULL dept 40000, IT 90000, HR 60000, Finance 82000, Claims 51500 (average of 55000 and 48000, because PERCENTILE_CONT interpolates; PERCENTILE_DISC would return 48000).

### 28. Policies active on a given date

```sql
DECLARE @On DATE = '2025-12-01';

SELECT po.PolicyNo, pa.Name, po.StartDate, po.EndDate
FROM   Policies po
JOIN   Patients pa ON pa.PatientId = po.PatientId
WHERE  @On BETWEEN po.StartDate AND po.EndDate
ORDER BY po.PolicyNo;
```

**Result:** POL-1001 Ravi Kumar, POL-1002 Sunita Shah, POL-1004 Kavya Nair. POL-1003 (Arjun Mehta) ended on 2024-12-31. Overlap test for a period `[@From, @To]`: `StartDate <= @To AND EndDate >= @From`.

### 29. String aggregate: employees per department

```sql
SELECT d.Name AS Dept,
       STRING_AGG(e.Name, ', ') WITHIN GROUP (ORDER BY e.Name) AS Employees,
       COUNT(*) AS Headcount
FROM   Departments d
JOIN   Employees e ON e.DeptId = d.DeptId
GROUP BY d.Name
ORDER BY d.Name;
```

**Result**

```text
Dept     Employees             Headcount
Claims   Kabir, Meera          2
Finance  Neha, Pooja           2
HR       Priya                 1
IT       Amit, Anita, Rohit    3
```

`STRING_AGG` needs SQL Server 2017+. The older trick is `STUFF((SELECT ', ' + Name FROM ... FOR XML PATH('')), 1, 2, '')`.

### 30. String split and name splitting

```sql
-- Comma-separated ids from an app -> rows
DECLARE @Ids VARCHAR(100) = '1001,1003,1005';

SELECT c.ClaimId, c.Amount, c.Status
FROM   STRING_SPLIT(@Ids, ',') s
JOIN   Claims c ON c.ClaimId = TRY_CAST(s.value AS INT);
-- 1001 45000 Settled | 1003 30000 Approved | 1005 250000 Settled

-- SQL Server 2022: keep the original position
SELECT value, ordinal FROM STRING_SPLIT('Pune,Mumbai,Delhi', ',', 1);
-- Pune 1 | Mumbai 2 | Delhi 3

-- First and last name from Patients.Name
SELECT Name,
       LEFT(Name, CHARINDEX(' ', Name) - 1)              AS FirstName,
       SUBSTRING(Name, CHARINDEX(' ', Name) + 1, 50)     AS LastName
FROM   Patients;
-- Ravi Kumar -> Ravi | Kumar, Sunita Shah -> Sunita | Shah, ... Imran Khan -> Imran | Khan
```

`STRING_SPLIT` (2016+) doesn't guarantee output order without the `enable_ordinal` argument. The name split fails (`CHARINDEX` returns 0, so `LEFT(Name, -1)` errors) for a name without a space; guard with `CASE WHEN CHARINDEX(' ', Name) > 0 ...`. A table-valued parameter is a better way to pass id lists from an app than a delimited string.

## 3. Checklist

- [ ] Answer the key, join and normalization questions in one or two sentences each
- [ ] Explain DELETE vs TRUNCATE vs DROP, WHERE vs HAVING, UNION vs UNION ALL
- [ ] Compare procedures vs functions, CTEs vs temp tables vs table variables, clustered vs nonclustered indexes
- [ ] Solve 2nd and Nth highest salary at least three ways and explain the Neha/Pooja tie
- [ ] Write ROW_NUMBER / RANK / DENSE_RANK queries for top-N-per-group problems
- [ ] Use NOT EXISTS / LEFT JOIN anti-joins and explain the NOT IN NULL trap
- [ ] Find and delete duplicates with ROW_NUMBER in a CTE
- [ ] Write running totals and LAG/LEAD comparisons with explicit ROWS frames
- [ ] Pivot with conditional aggregation and with PIVOT
- [ ] Walk a hierarchy with a recursive CTE, showing level and path
- [ ] Solve gaps-and-islands and consecutive-days problems with the ROW_NUMBER subtraction trick
- [ ] Use STRING_AGG and STRING_SPLIT, and know their version requirements
