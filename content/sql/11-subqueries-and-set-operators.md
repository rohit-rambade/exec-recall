# Subqueries & Set Operators

Queries inside queries and queries stacked on top of each other: scalar, multi-row and correlated subqueries, EXISTS vs IN, the NOT IN NULL trap, derived tables, subqueries in every clause, and the set operators UNION, UNION ALL, INTERSECT and EXCEPT. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. What a Subquery Is

A subquery (inner query) is a `SELECT` in parentheses inside another statement. The outer query uses its result as a value, a list, or a table.

| Kind | Returns | Used with | Example |
| --- | --- | --- | --- |
| Scalar | One row, one column | `=`, `>`, in `SELECT` list, anywhere a value fits | `(SELECT AVG(Salary) FROM Employees)` |
| Multi-row | One column, many rows | `IN`, `NOT IN`, `ANY`/`SOME`, `ALL` | `DeptId IN (SELECT DeptId FROM ...)` |
| Table (derived table) | Many rows and columns | `FROM`, `JOIN`, `APPLY` | `FROM (SELECT ...) AS t` |
| Existence | True / false | `EXISTS`, `NOT EXISTS` | `WHERE EXISTS (SELECT 1 FROM ...)` |

| | Self-contained | Correlated |
| --- | --- | --- |
| References outer query? | No | Yes (`WHERE e2.DeptId = e.DeptId`) |
| Can run on its own? | Yes | No |
| Logical evaluation | Once | Once per outer row (the optimizer often rewrites it as a join) |

## 2. Scalar Subqueries

A scalar subquery returns exactly one value. It can appear wherever an expression can.

```sql
-- Employees earning more than the company average (75,777.78)
SELECT Name, Salary
FROM Employees
WHERE Salary > (SELECT AVG(Salary) FROM Employees)
ORDER BY Salary DESC, EmpId;
-- Anita 150000.00 | Rohit 90000.00 | Neha 82000.00 | Pooja 82000.00
```

```sql
-- The highest-paid employee
SELECT Name, Salary
FROM Employees
WHERE Salary = (SELECT MAX(Salary) FROM Employees);    -- Anita 150000.00
```

```sql
-- Scalar subquery in the SELECT list
SELECT Name, Salary,
       Salary - (SELECT AVG(Salary) FROM Employees) AS DiffFromAvg
FROM Employees
WHERE EmpId IN (1, 8);
-- Anita  150000.00   74222.222223
-- Sahil   40000.00  -35777.777777
```

**Rules**

- If a scalar subquery returns **no rows**, its value is **NULL** (and `x = NULL` is never true).
- If it returns **more than one row**, the statement fails at run time:

```sql
SELECT Name FROM Employees
WHERE DeptId = (SELECT DeptId FROM Departments WHERE City = 'Pune');   -- IT and Finance
-- Msg 512: Subquery returned more than 1 value. This is not permitted when the subquery
-- follows =, !=, <, <= , >, >= or when the subquery is used as an expression.
```

Fix with `IN`, or make the subquery provably single-valued (aggregate, `TOP (1)` with `ORDER BY`, or filter on a unique key). The error appears only when the data has duplicates, so it can pass testing and fail in production.

## 3. Multi-Row Subqueries: IN, ANY/SOME, ALL

### IN and NOT IN

```sql
-- Employees in Pune departments (IT = 1, Finance = 3)
SELECT Name
FROM Employees
WHERE DeptId IN (SELECT DeptId FROM Departments WHERE City = 'Pune')
ORDER BY EmpId;
-- Anita, Rohit, Amit, Neha, Pooja

-- Employees NOT in Pune departments
SELECT Name
FROM Employees
WHERE DeptId NOT IN (SELECT DeptId FROM Departments WHERE City = 'Pune')
ORDER BY EmpId;
-- Priya, Kabir, Meera      (Sahil missing: NULL NOT IN (1, 3) is UNKNOWN)
```

`IN` with a subquery automatically ignores duplicates in the list; it is a semi-join, so outer rows are never repeated.

### ANY / SOME and ALL

`ANY` (same as `SOME`) is true if the comparison holds for **at least one** value. `ALL` is true if it holds for **every** value. IT salaries are 150,000, 90,000 and 75,000.

```sql
-- More than ANY IT salary  =  more than the minimum (75,000)
SELECT Name, Salary FROM Employees
WHERE Salary > ANY (SELECT Salary FROM Employees WHERE DeptId = 1)
ORDER BY Salary DESC, EmpId;
-- Anita 150000 | Rohit 90000 | Neha 82000 | Pooja 82000

-- More than ALL IT salaries  =  more than the maximum (150,000)
SELECT Name FROM Employees
WHERE Salary > ALL (SELECT Salary FROM Employees WHERE DeptId = 1);
-- (no rows)

-- Less than ALL IT salaries  =  less than 75,000
SELECT Name, Salary FROM Employees
WHERE Salary < ALL (SELECT Salary FROM Employees WHERE DeptId = 1)
ORDER BY Salary DESC;
-- Priya 60000 | Kabir 55000 | Meera 48000 | Sahil 40000
```

| Expression | Equivalent |
| --- | --- |
| `x = ANY (subquery)` | `x IN (subquery)` |
| `x <> ALL (subquery)` | `x NOT IN (subquery)` |
| `x > ANY (subquery)` | `x > (SELECT MIN(...))` |
| `x > ALL (subquery)` | `x > (SELECT MAX(...))` (but see the empty-set gotcha) |

**Gotchas**

- `ALL` over an **empty** subquery is **true** for every row: `WHERE Salary > ALL (SELECT Salary FROM Employees WHERE DeptId = 5)` returns all 9 employees (Legal has nobody). `> (SELECT MAX(...))` would return none, because MAX of nothing is NULL.
- `ALL` over a list containing **NULL** is never true (same trap as `NOT IN`).
- `x <> ANY (...)` means "differs from at least one value", which is almost always true. People usually mean `<> ALL` / `NOT IN`.

Most developers write `MIN`/`MAX` or `EXISTS` instead of `ANY`/`ALL`; know them for interviews and for reading old code.

## 4. Correlated Subqueries

A correlated subquery refers to a column of the outer query, so logically it is evaluated **once per outer row**.

```sql
-- Employees who earn more than their own department's average
SELECT e.Name, e.DeptId, e.Salary
FROM Employees e
WHERE e.Salary > (SELECT AVG(e2.Salary)
                  FROM Employees e2
                  WHERE e2.DeptId = e.DeptId)      -- correlation
ORDER BY e.EmpId;
-- Anita  1  150000.00   (IT avg 105,000)
-- Kabir  4   55000.00   (Claims avg 51,500)
```

Sahil is excluded: for him the subquery filters on `e2.DeptId = NULL`, finds nothing, and returns NULL.

```sql
-- Top earner(s) in each department (ties included)
SELECT e.Name, e.DeptId, e.Salary
FROM Employees e
WHERE e.Salary = (SELECT MAX(e2.Salary) FROM Employees e2 WHERE e2.DeptId = e.DeptId)
ORDER BY e.EmpId;
-- Anita 1 | Priya 2 | Neha 3 | Kabir 4 | Pooja 3      (Neha and Pooja tie at 82,000)
```

```sql
-- Latest claim per policy
SELECT c.PolicyId, c.ClaimId, c.ClaimDate
FROM Claims c
WHERE c.ClaimDate = (SELECT MAX(c2.ClaimDate) FROM Claims c2 WHERE c2.PolicyId = c.PolicyId)
ORDER BY c.PolicyId;
-- 1 1002 2025-09-02 | 2 1004 2025-12-01 | 3 1006 2024-08-11 | 4 1007 2025-11-05
```

```sql
-- Policies where claims exceed 30% of the sum insured
SELECT p.PolicyNo, p.SumInsured
FROM Policies p
WHERE (SELECT SUM(c.Amount) FROM Claims c WHERE c.PolicyId = p.PolicyId) > 0.30 * p.SumInsured;
-- POL-1001 (165,000 of 500,000 = 33%)
-- POL-1002 (115,000 of 300,000 = 38.3%)
-- POL-1003 (310,000 of 1,000,000 = 31%)       POL-1004 is 7.5%
```

**Performance:** "runs once per row" is the logical model. SQL Server usually transforms correlated subqueries into joins or semi-joins, so they are often as fast as the equivalent join. Check the execution plan; problems appear mainly with correlated subqueries in the `SELECT` list that cannot be decorrelated, or with non-sargable correlation predicates. Window functions (`AVG(Salary) OVER (PARTITION BY DeptId)`) often replace "compare to group aggregate" subqueries with a single pass.

## 5. EXISTS vs IN

`EXISTS (subquery)` is true if the subquery returns at least one row. The select list inside does not matter (`SELECT 1`, `SELECT *` and `SELECT NULL` behave the same); SQL Server stops at the first match.

```sql
-- Patients with at least one pending claim
SELECT pt.Name
FROM Patients pt
WHERE EXISTS (SELECT 1
              FROM Policies p
              JOIN Claims c ON c.PolicyId = p.PolicyId
              WHERE p.PatientId = pt.PatientId
                AND c.Status = 'Pending');
-- Ravi Kumar (1002), Kavya Nair (1007)

-- Departments that have someone earning over 80,000
SELECT d.Name
FROM Departments d
WHERE EXISTS (SELECT 1 FROM Employees e WHERE e.DeptId = d.DeptId AND e.Salary > 80000);
-- IT, Finance
```

| | `IN (subquery)` | `EXISTS (subquery)` |
| --- | --- | --- |
| Checks | Value is in the returned list | Any row is returned |
| Usually | Self-contained | Correlated |
| Multiple columns | No (one column only) | Yes, any correlation condition |
| NULLs in list | `IN`: harmless. `NOT IN`: breaks everything | `NOT EXISTS`: safe |
| Duplicates in outer result | Never | Never |
| Performance in SQL Server | Usually same plan as EXISTS | Usually same plan as IN |

**Rule of thumb:** `IN` reads well for a short list or a simple key lookup; `EXISTS` for correlated or multi-column conditions; and **always `NOT EXISTS` instead of `NOT IN`** unless the column is guaranteed NOT NULL.

## 6. The NOT IN NULL Trap vs NOT EXISTS

**Find employees who manage nobody.**

```sql
SELECT Name
FROM Employees
WHERE EmpId NOT IN (SELECT ManagerId FROM Employees);
-- (no rows!)
```

The subquery returns `NULL, 1, 2, 1, 1, 1, 6, 1, 5` (Anita's ManagerId is NULL). For Amit (EmpId 3):

```text
3 NOT IN (NULL, 1, 2, 6, 5)
= 3 <> NULL AND 3 <> 1 AND 3 <> 2 AND 3 <> 6 AND 3 <> 5
= UNKNOWN   AND TRUE   AND TRUE   AND TRUE   AND TRUE
= UNKNOWN          -> WHERE keeps only TRUE, so the row is dropped
```

Every row ends up UNKNOWN or FALSE, so nothing is returned. No error, no warning.

**Fixes**

```sql
-- 1) NOT EXISTS (preferred)
SELECT e.Name
FROM Employees e
WHERE NOT EXISTS (SELECT 1 FROM Employees r WHERE r.ManagerId = e.EmpId)
ORDER BY e.EmpId;
-- Amit, Priya, Meera, Sahil, Pooja

-- 2) Filter the NULLs out of the list
SELECT Name FROM Employees
WHERE EmpId NOT IN (SELECT ManagerId FROM Employees WHERE ManagerId IS NOT NULL);
-- same 5 rows

-- 3) LEFT JOIN anti-join
SELECT e.Name
FROM Employees e
LEFT JOIN Employees r ON r.ManagerId = e.EmpId
WHERE r.EmpId IS NULL;
-- same 5 rows
```

The same trap: `SELECT Name FROM Departments WHERE DeptId NOT IN (SELECT DeptId FROM Employees)` returns nothing because of Sahil's NULL, while the `NOT EXISTS` version returns **Legal**.

`NOT IN` is safe when the subquery column is declared `NOT NULL`, e.g. `Policies.PatientId`:

```sql
SELECT Name FROM Patients
WHERE PatientId NOT IN (SELECT PatientId FROM Policies);   -- Imran Khan
```

Even then, `NOT EXISTS` protects you if someone later makes the column nullable.

| Outer value / list | `IN` | `NOT IN` |
| --- | --- | --- |
| Value in list | TRUE | FALSE |
| Value not in list, no NULLs | FALSE | TRUE |
| Value not in list, list has NULL | UNKNOWN | **UNKNOWN (row lost)** |
| Outer value is NULL | UNKNOWN | UNKNOWN |
| Empty list | FALSE | TRUE |

## 7. Subqueries in SELECT, FROM, WHERE and HAVING

### In SELECT (correlated scalar)

```sql
SELECT d.Name,
       (SELECT COUNT(*)    FROM Employees e WHERE e.DeptId = d.DeptId) AS Headcount,
       (SELECT MAX(Salary) FROM Employees e WHERE e.DeptId = d.DeptId) AS TopSalary
FROM Departments d
ORDER BY d.DeptId;
```

```text
Name     Headcount  TopSalary
-------  ---------  ---------
IT       3          150000.00
HR       1          60000.00
Finance  2          82000.00
Claims   2          55000.00
Legal    0          NULL
```

Fine for one or two values; for many columns, a `LEFT JOIN` to a grouped derived table or `OUTER APPLY` is cleaner and avoids repeating the correlation.

### In FROM: derived tables

A derived table is a subquery in `FROM`. It **must have an alias**, and every column must have a name.

```sql
SELECT t.DeptId, t.Headcount, t.AvgSalary
FROM (
    SELECT DeptId, COUNT(*) AS Headcount, AVG(Salary) AS AvgSalary
    FROM Employees
    WHERE DeptId IS NOT NULL
    GROUP BY DeptId
) AS t
WHERE t.AvgSalary > 80000
ORDER BY t.DeptId;
-- 1  3  105000.000000
-- 3  2   82000.000000
```

```sql
SELECT * FROM (SELECT DeptId, COUNT(*) FROM Employees GROUP BY DeptId);
-- Msg 102 / Msg 8155: a derived table needs an alias, and
-- "No column name was specified for column 2 of 't'." if a column has no name
```

Derived tables let you use column aliases in the outer `WHERE`, filter on window-function results, and aggregate before joining (to avoid join fan-out). The outer query cannot see the derived table's `ORDER BY`; `ORDER BY` inside it is not allowed without `TOP`/`OFFSET`. For readability, a CTE is the same thing with the subquery moved to the top (see **CTEs & Recursive Queries**).

### In WHERE

Covered above: scalar comparison, `IN`, `ANY`/`ALL`, `EXISTS`.

### In HAVING

```sql
-- Departments whose average salary is above the company average
SELECT d.Name, AVG(e.Salary) AS AvgSalary
FROM Employees e
JOIN Departments d ON d.DeptId = e.DeptId
GROUP BY d.Name
HAVING AVG(e.Salary) > (SELECT AVG(Salary) FROM Employees)
ORDER BY AvgSalary DESC;
-- IT       105000.000000
-- Finance   82000.000000
```

### Subqueries in other statements

```sql
-- UPDATE with a correlated subquery (inside a transaction so you can roll back)
BEGIN TRAN;
UPDATE p
SET    p.SumInsured = p.SumInsured * 1.10
FROM   Policies p
WHERE  EXISTS (SELECT 1 FROM Claims c WHERE c.PolicyId = p.PolicyId AND c.Status = 'Pending');
-- 2 rows affected (policies 1 and 4)
ROLLBACK;

-- INSERT ... SELECT is also a "subquery" use
-- INSERT INTO Archive (ClaimId) SELECT ClaimId FROM Claims WHERE YEAR(ClaimDate) = 2024;
```

## 8. UNION and UNION ALL

Set operators combine the results of two queries **vertically** (rows), unlike joins which combine **horizontally** (columns).

```mermaid
flowchart LR
    A[Query 1 rows] --> U{Set operator}
    B[Query 2 rows] --> U
    U -->|UNION ALL| R1[All rows, duplicates kept]
    U -->|UNION| R2[Distinct rows]
    U -->|INTERSECT| R3[Rows in both]
    U -->|EXCEPT| R4[Rows in first, not in second]
```

```sql
SELECT City FROM Patients        -- Pune, Mumbai, Delhi, Pune, Mumbai
UNION
SELECT City FROM Hospitals       -- Pune, Mumbai, Delhi, Pune
ORDER BY City;
-- Delhi, Mumbai, Pune                        -> 3 rows (duplicates removed)

SELECT City FROM Patients
UNION ALL
SELECT City FROM Hospitals;
-- 5 + 4 = 9 rows, duplicates kept
```

**A combined directory**

```sql
SELECT Name, 'Employee' AS Kind FROM Employees
UNION ALL
SELECT Name, 'Patient'          FROM Patients
ORDER BY Kind, Name;
-- 9 employees + 5 patients = 14 rows; column names come from the first query
```

| | UNION | UNION ALL |
| --- | --- | --- |
| Duplicates | Removed (across both inputs and within each) | Kept |
| Extra work | Sort or hash to deduplicate | None |
| Speed | Slower | Faster |
| Use when | You need distinct rows | Inputs cannot overlap, or duplicates are meaningful |

Default to `UNION ALL`; use `UNION` only when you really need de-duplication. Many "slow UNION" problems disappear with `UNION ALL`.

```sql
-- Hospitals with pending OR settled claims
SELECT HospitalId FROM Claims WHERE Status = 'Pending'    -- 2, 1
UNION
SELECT HospitalId FROM Claims WHERE Status = 'Settled';   -- 1, 3, 3
-- 1, 2, 3                (UNION ALL would give 5 rows: 2, 1, 1, 3, 3)
```

## 9. INTERSECT and EXCEPT

`INTERSECT` returns distinct rows that appear in **both** results. `EXCEPT` returns distinct rows from the **first** result that do not appear in the second (Oracle calls it `MINUS`; SQL Server does not support that keyword).

```sql
-- Hospitals with both a Settled and a Pending claim
SELECT HospitalId FROM Claims WHERE Status = 'Settled'    -- {1, 3}
INTERSECT
SELECT HospitalId FROM Claims WHERE Status = 'Pending';   -- {1, 2}
-- 1 (City Care)

-- Settled but never Pending
SELECT HospitalId FROM Claims WHERE Status = 'Settled'
EXCEPT
SELECT HospitalId FROM Claims WHERE Status = 'Pending';
-- 3 (Apollo Plus)

-- Pending but never Settled: EXCEPT is not symmetric
SELECT HospitalId FROM Claims WHERE Status = 'Pending'
EXCEPT
SELECT HospitalId FROM Claims WHERE Status = 'Settled';
-- 2 (Lifeline)
```

**Anti-join on keys with EXCEPT**

```sql
SELECT HospitalId FROM Hospitals EXCEPT SELECT HospitalId FROM Claims;   -- 4 (Sunrise)
SELECT PatientId  FROM Patients  EXCEPT SELECT PatientId  FROM Policies; -- 105 (Imran Khan)
SELECT DeptId     FROM Departments EXCEPT SELECT DeptId FROM Employees;  -- 5 (Legal)
```

The last one works even though Employees contains a NULL DeptId, because **set operators treat NULLs as equal** (unlike `=` and `NOT IN`). The reverse shows it too:

```sql
SELECT DeptId FROM Employees EXCEPT SELECT DeptId FROM Departments;   -- NULL (Sahil's)
```

**Compare two result sets** (e.g. before/after a change, or two environments): `(A EXCEPT B)` and `(B EXCEPT A)` both empty means the sets are identical (ignoring duplicates).

**Limitation:** `EXCEPT` and `INTERSECT` return only the compared columns. To get the full rows back, join to the result or use `EXISTS` / `NOT EXISTS` with all the columns, which also lets you return duplicates.

## 10. Set Operator Rules

1. Every query must have the **same number of columns**.
2. Corresponding columns must have **compatible types**; the result uses the type with higher precedence, which can cause conversion errors:

```sql
SELECT EmpId FROM Employees
UNION
SELECT Name FROM Employees;
-- Msg 245: Conversion failed when converting the varchar value 'Anita' to data type int.
```

3. **Column names come from the first query.** Aliases in later queries are ignored.
4. **`ORDER BY` only once, at the very end**, applying to the whole result. It may use column names/aliases from the first query.
5. Duplicate detection treats **NULLs as equal**.
6. **Precedence:** `INTERSECT` binds tighter than `UNION` and `EXCEPT`; `UNION` and `EXCEPT` are evaluated left to right. Use parentheses to be explicit:

```sql
SELECT HospitalId FROM Hospitals                              -- {1,2,3,4}
EXCEPT
SELECT HospitalId FROM Claims WHERE Status = 'Pending'        -- {1,2}
INTERSECT
SELECT HospitalId FROM Claims WHERE Status = 'Settled';       -- {1,3}
-- INTERSECT first: {1,2} ∩ {1,3} = {1};  then {1,2,3,4} EXCEPT {1}  ->  2, 3, 4

(SELECT HospitalId FROM Hospitals
 EXCEPT
 SELECT HospitalId FROM Claims WHERE Status = 'Pending')
INTERSECT
SELECT HospitalId FROM Claims WHERE Status = 'Settled';
-- {3,4} ∩ {1,3}  ->  3
```

7. `UNION`, `INTERSECT` and `EXCEPT` remove duplicates; only `UNION ALL` keeps them. SQL Server has no `INTERSECT ALL` / `EXCEPT ALL`.
8. `TEXT`, `NTEXT`, `IMAGE`, `XML` columns cannot be compared by `UNION` / `INTERSECT` / `EXCEPT` (they cannot be de-duplicated); `UNION ALL` works.
9. `SELECT ... INTO NewTable` goes in the **first** query.

## 11. Joins vs Subqueries: Which to Use

Most subqueries can be written as joins and vice versa, and SQL Server often produces the same plan. Choose for **clarity and correctness**.

| Need | Best tool | Why |
| --- | --- | --- |
| Columns from both tables | JOIN | Subqueries in WHERE cannot return columns |
| "Has at least one" | `EXISTS` / `IN` | No duplicate outer rows |
| "Has none" | `NOT EXISTS` | NULL-safe |
| Compare to an aggregate | Scalar subquery or window function | Clear intent |
| Aggregate then join | Derived table / CTE | Avoids fan-out double counting |
| Per-row TOP N | `CROSS APPLY` / `OUTER APPLY` | Correlated table expression |
| Stack two similar results | `UNION ALL` | Vertical combination |
| Compare whole rows between sets | `EXCEPT` / `INTERSECT` | NULL-equal, concise |

**Same result, three ways: departments with no employees**

```sql
SELECT d.Name FROM Departments d
WHERE NOT EXISTS (SELECT 1 FROM Employees e WHERE e.DeptId = d.DeptId);   -- Legal

SELECT d.Name FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
WHERE e.EmpId IS NULL;                                                     -- Legal

SELECT d.Name FROM Departments d
WHERE d.DeptId IN (SELECT DeptId FROM Departments
                   EXCEPT SELECT DeptId FROM Employees);                   -- Legal
```

**Watch out**

- A join to a one-to-many table repeats outer rows; `EXISTS`/`IN` never do.
- A scalar subquery that unexpectedly returns several rows throws error 512 at run time.
- Deeply nested subqueries are hard to read; flatten them with CTEs.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A scalar subquery must return at most one row (error 512 otherwise); zero rows gives NULL.
- `IN` = `= ANY`; `NOT IN` = `<> ALL`.
- `ALL` over an empty set is true; over a set containing NULL it is never true.
- Correlated subqueries reference the outer query; logically once per row, but often optimized into joins.
- `EXISTS` stops at the first match; the select list inside is ignored.
- **`NOT IN` returns no rows if the subquery contains a NULL.** Use `NOT EXISTS`.
- Derived tables need an alias and named columns; no `ORDER BY` inside without `TOP`/`OFFSET`.
- `UNION` removes duplicates (cost: sort/hash); `UNION ALL` keeps them (faster).
- `INTERSECT` = in both; `EXCEPT` = in first but not second; not symmetric.
- Set operators: same column count, compatible types, names from the first query, one `ORDER BY` at the end, NULLs treated as equal, `INTERSECT` has higher precedence.

**Cheat sheet**

```sql
-- Scalar
WHERE Salary > (SELECT AVG(Salary) FROM Employees)

-- Multi-row
WHERE DeptId IN (SELECT DeptId FROM Departments WHERE City = 'Pune')
WHERE Salary > ALL (SELECT Salary FROM Employees WHERE DeptId = 1)
WHERE Salary > ANY (SELECT Salary FROM Employees WHERE DeptId = 1)

-- Correlated
WHERE e.Salary > (SELECT AVG(e2.Salary) FROM Employees e2 WHERE e2.DeptId = e.DeptId)

-- Existence (semi / anti)
WHERE EXISTS     (SELECT 1 FROM Claims c WHERE c.HospitalId = h.HospitalId)
WHERE NOT EXISTS (SELECT 1 FROM Claims c WHERE c.HospitalId = h.HospitalId)

-- Derived table
SELECT t.* FROM (SELECT DeptId, AVG(Salary) AS AvgSal FROM Employees GROUP BY DeptId) AS t
WHERE t.AvgSal > 80000;

-- Set operators
q1 UNION q2        -- distinct
q1 UNION ALL q2    -- keep duplicates
q1 INTERSECT q2    -- in both
q1 EXCEPT q2       -- in q1 only
-- ORDER BY once, at the end
```

**Checklist**

- [ ] Write a scalar subquery and explain error 512
- [ ] Use IN, ANY and ALL and state their MIN/MAX equivalents
- [ ] Find employees above their department average with a correlated subquery
- [ ] Explain why `EmpId NOT IN (SELECT ManagerId FROM Employees)` returns nothing, and fix it
- [ ] Rewrite an anti-join three ways (NOT EXISTS, LEFT JOIN IS NULL, EXCEPT)
- [ ] Use a derived table to filter on an aggregate alias
- [ ] Explain UNION vs UNION ALL and when each is right
- [ ] Use INTERSECT and EXCEPT and explain operator precedence
- [ ] List the rules every set operation must follow

**Interview questions (short answers)**

1. **What is a subquery?** A SELECT nested inside another statement, used as a value, list, table or existence test.
2. **Correlated vs non-correlated subquery?** A correlated subquery references outer-query columns and is logically run per outer row; a non-correlated one runs independently once.
3. **What happens if a scalar subquery returns two rows?** Run-time error 512.
4. **EXISTS vs IN?** IN checks membership in a value list; EXISTS checks whether any row is returned. Performance is usually the same in SQL Server; NOT EXISTS is NULL-safe while NOT IN is not.
5. **Why can NOT IN return no rows?** If the list contains NULL, `x <> NULL` is UNKNOWN, so the whole NOT IN is never TRUE.
6. **What does SELECT 1 inside EXISTS mean?** Nothing special; EXISTS ignores the select list and only checks whether rows exist.
7. **What is a derived table?** A subquery in the FROM clause; it must be aliased and its columns named.
8. **UNION vs UNION ALL?** UNION removes duplicates (extra sort/hash); UNION ALL keeps all rows and is faster.
9. **UNION vs JOIN?** UNION stacks rows from similar queries; JOIN combines columns from related tables.
10. **What do INTERSECT and EXCEPT do?** INTERSECT returns distinct rows in both queries; EXCEPT returns distinct rows in the first but not the second.
11. **Rules for set operators?** Same number of columns, compatible types, names from the first query, ORDER BY only at the end.
12. **How do set operators treat NULL?** As equal to each other when removing duplicates or comparing rows.
13. **What is the precedence of set operators?** INTERSECT first, then UNION and EXCEPT left to right.
14. **What does `> ALL` return for an empty subquery?** TRUE for every row.
15. **When would you choose a subquery over a join?** For existence checks (no duplicates), NULL-safe anti-joins, and comparisons with an aggregate; use joins when you need columns from both tables.
