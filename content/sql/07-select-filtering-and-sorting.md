# SELECT, Filtering & Sorting

The everyday query: choosing columns and expressions, filtering rows with WHERE (comparison and logical operators, BETWEEN, IN, LIKE, NULL handling), removing duplicates, sorting with ORDER BY, limiting rows with TOP and OFFSET-FETCH, and using CASE to compute or sort. All examples use the sample database (see "Sample Database").

## 1. SELECT Basics

```sql
SELECT EmpId, Name, Salary
FROM dbo.Employees;                 -- 9 rows, in no guaranteed order
```

**Without ORDER BY, row order is not guaranteed.** It often looks like primary key order, but it can change with parallelism, indexes or data changes. If order matters, say so.

### Aliases

```sql
SELECT  e.Name             AS EmployeeName,       -- column alias with AS (recommended)
        e.Salary * 12      AS AnnualSalary,
        e.HireDate         [Hire Date],           -- AS is optional; brackets for spaces
        'Active'           AS Status              -- a literal column
FROM dbo.Employees AS e                           -- table alias
WHERE e.DeptId = 1;
-- EmployeeName  AnnualSalary  Hire Date   Status
-- Anita         1800000.00    2015-06-01  Active
-- Rohit         1080000.00    2019-04-15  Active
-- Amit           900000.00    2021-01-10  Active
```

Avoid the old `AnnualSalary = Salary * 12` alias form and string-literal aliases (`'Annual'`); `AS name` is clearest. Once a table has an alias, refer to it by the alias.

### Expressions

```sql
SELECT Name + ' (' + City + ')' AS Label FROM dbo.Departments WHERE DeptId <= 2;
-- IT (Pune)
-- HR (Mumbai)

SELECT ClaimId, Amount, ApprovedAmount, Amount - ApprovedAmount AS Shortfall
FROM dbo.Claims
WHERE ClaimId IN (1001, 1002);
-- 1001  45000.00   40000.00  5000.00
-- 1002  120000.00  NULL      NULL      (any arithmetic with NULL gives NULL)
```

`+` with a NULL string also gives NULL; `CONCAT` treats NULL as empty (see "Built-in Functions").

### SELECT without FROM

```sql
SELECT 2 + 3 AS Five, GETDATE() AS Now, DB_NAME() AS CurrentDb;
```

### Why avoid SELECT *

- **Performance:** reads and sends every column, including wide ones; prevents covering indexes, so the engine does extra key lookups.
- **Fragility:** adding, removing or reordering columns changes the result shape and can break code (`INSERT ... SELECT *`, positional readers, views that were created with `*` keep the old column list until refreshed).
- **Clarity:** an explicit column list documents what the code needs.

`SELECT *` is fine for ad hoc exploring and inside `EXISTS (SELECT * ...)`, where no columns are actually read.

## 2. WHERE: Comparison and Logical Operators

| Operator | Meaning |
| --- | --- |
| `=` | Equal |
| `<>` or `!=` | Not equal (`<>` is ANSI) |
| `>`, `<`, `>=`, `<=` | Greater / less than |
| `AND`, `OR`, `NOT` | Logical operators |

```sql
SELECT Name, Salary
FROM dbo.Employees
WHERE Salary >= 80000;
-- Anita  150000.00
-- Rohit   90000.00
-- Neha    82000.00
-- Pooja   82000.00
```

String comparisons follow the collation: with the default case-insensitive collation, `WHERE Name = 'neha'` matches Neha. Trailing spaces are ignored in `=`.

### Operator precedence

`NOT` is evaluated first, then `AND`, then `OR`. Mixing `AND` and `OR` without parentheses is a common bug.

```sql
-- Intended: IT or Finance employees earning over 85,000
SELECT Name, DeptId, Salary
FROM dbo.Employees
WHERE DeptId = 1 OR DeptId = 3 AND Salary > 85000;
-- Read as: DeptId = 1 OR (DeptId = 3 AND Salary > 85000)
-- Anita  1  150000.00
-- Rohit  1   90000.00
-- Amit   1   75000.00     <- wrong: Amit earns less than 85,000

SELECT Name, DeptId, Salary
FROM dbo.Employees
WHERE (DeptId = 1 OR DeptId = 3) AND Salary > 85000;
-- Anita  1  150000.00
-- Rohit  1   90000.00
```

**Rule:** whenever a WHERE mixes AND and OR, add parentheses.

Arithmetic precedence: `*`, `/`, `%` before `+`, `-`; comparison operators after arithmetic.

### Sargable predicates

A predicate is **sargable** (Search ARGument ABLE) when SQL Server can use an index seek for it. Keep the column bare on one side:

| Not sargable | Sargable rewrite |
| --- | --- |
| `WHERE YEAR(HireDate) = 2021` | `WHERE HireDate >= '2021-01-01' AND HireDate < '2022-01-01'` |
| `WHERE Salary * 12 > 1000000` | `WHERE Salary > 1000000 / 12.0` |
| `WHERE LEFT(Name, 1) = 'A'` | `WHERE Name LIKE 'A%'` |
| `WHERE ISNULL(DeptId, 0) = 1` | `WHERE DeptId = 1` |

Both forms of the first row return Amit and Pooja (hired in 2021); only the second can seek an index on `HireDate`.

## 3. BETWEEN and IN

### BETWEEN (inclusive at both ends)

```sql
SELECT Name, Salary
FROM dbo.Employees
WHERE Salary BETWEEN 55000 AND 82000          -- same as >= 55000 AND <= 82000
ORDER BY Salary;
-- Kabir   55000.00
-- Priya   60000.00
-- Amit    75000.00
-- Neha    82000.00
-- Pooja   82000.00

SELECT Name, HireDate
FROM dbo.Employees
WHERE HireDate BETWEEN '2019-01-01' AND '2020-12-31'
ORDER BY HireDate;
-- Rohit  2019-04-15
-- Neha   2019-11-20
-- Priya  2020-07-01
```

- The low value must come first: `BETWEEN 82000 AND 55000` returns nothing.
- `NOT BETWEEN` excludes both ends.
- **Dates with times:** `BETWEEN '2025-01-01' AND '2025-01-31'` on a `DATETIME` column misses everything after midnight on the 31st. Prefer half-open ranges: `>= '2025-01-01' AND < '2025-02-01'`. (It is safe here only because `HireDate` is `DATE`.)

### IN and NOT IN

```sql
SELECT Name, DeptId FROM dbo.Employees WHERE DeptId IN (2, 4);
-- Priya  2
-- Kabir  4
-- Meera  4

SELECT Name, DeptId FROM dbo.Employees WHERE DeptId NOT IN (1, 3);
-- Priya  2
-- Kabir  4
-- Meera  4
-- (Sahil is missing: NULL NOT IN (1, 3) is UNKNOWN, not TRUE)
```

`IN` also takes a subquery:

```sql
SELECT Name FROM dbo.Patients
WHERE PatientId IN (SELECT PatientId FROM dbo.Policies);
-- Ravi Kumar, Sunita Shah, Arjun Mehta, Kavya Nair (Imran Khan has no policy)
```

**The NOT IN + NULL trap.** If the subquery returns even one NULL, `NOT IN` returns **no rows**.

```sql
-- Employees who manage nobody
SELECT Name FROM dbo.Employees
WHERE EmpId NOT IN (SELECT ManagerId FROM dbo.Employees);
-- (0 rows)  because Anita's ManagerId is NULL, so every test becomes UNKNOWN

-- Fix 1: exclude NULLs
SELECT Name FROM dbo.Employees
WHERE EmpId NOT IN (SELECT ManagerId FROM dbo.Employees WHERE ManagerId IS NOT NULL);

-- Fix 2 (preferred): NOT EXISTS, which is NULL-safe
SELECT e.Name FROM dbo.Employees AS e
WHERE NOT EXISTS (SELECT 1 FROM dbo.Employees AS m WHERE m.ManagerId = e.EmpId);
-- Amit, Priya, Meera, Sahil, Pooja
```

Why: `x NOT IN (1, 2, NULL)` means `x <> 1 AND x <> 2 AND x <> NULL`, and `x <> NULL` is UNKNOWN, so the whole AND can never be TRUE.

## 4. LIKE and Wildcards

`LIKE` matches a string against a pattern. Case sensitivity follows the collation.

| Wildcard | Matches | Example | Matches in Employees |
| --- | --- | --- | --- |
| `%` | Any string of zero or more characters | `'A%'` | Anita, Amit |
| `_` | Exactly one character | `'_a%'` | Kabir, Sahil |
| `[ ]` | One character in the set or range | `'[AP]%'` | Anita, Amit, Priya, Pooja |
| `[^ ]` | One character **not** in the set or range | `'[^A-M]%'` | Rohit, Priya, Neha, Sahil, Pooja |

```sql
SELECT Name FROM dbo.Employees WHERE Name LIKE '%a' ORDER BY Name;
-- Anita, Meera, Neha, Pooja, Priya   (ends with a)

SELECT Name FROM dbo.Employees WHERE Name LIKE '%it%' ORDER BY Name;
-- Amit, Anita, Rohit                 (contains "it")

SELECT Name FROM dbo.Patients WHERE Name LIKE '% K%';
-- Ravi Kumar, Imran Khan             (a word starting with K after a space)

SELECT PolicyNo FROM dbo.Policies WHERE PolicyNo LIKE 'POL-100[1-2]';
-- POL-1001, POL-1002

SELECT Name FROM dbo.Employees WHERE Email NOT LIKE '%@example.com';
-- (0 rows)  Sahil's NULL email is neither LIKE nor NOT LIKE
```

### Matching the wildcard characters themselves

Put the character in brackets, or define an `ESCAPE` character.

```sql
DECLARE @Codes TABLE (Code VARCHAR(20));
INSERT INTO @Codes VALUES ('50%_OFF'), ('50_OFF'), ('500FF'), ('5%');

SELECT Code FROM @Codes WHERE Code LIKE '%[%]%';          -- contains a literal %
-- 50%_OFF, 5%

SELECT Code FROM @Codes WHERE Code LIKE '%!_%' ESCAPE '!'; -- contains a literal _
-- 50%_OFF, 50_OFF

SELECT Code FROM @Codes WHERE Code LIKE '50_OFF';          -- _ is a wildcard: any ONE character
-- 50_OFF    ('50%_OFF' has 7 characters and '500FF' has 5, so neither matches)
```

**Performance:** `LIKE 'abc%'` (fixed prefix) can seek an index. `LIKE '%abc'` or `'%abc%'` (leading wildcard) must scan. For heavy text search consider full-text search.

## 5. NULL and Three-Valued Logic

`NULL` means unknown or missing. Any comparison with NULL gives **UNKNOWN**, not TRUE or FALSE. `WHERE` keeps only rows where the condition is TRUE.

```sql
SELECT Name FROM dbo.Employees WHERE Email = NULL;    -- 0 rows (always UNKNOWN)
SELECT Name FROM dbo.Employees WHERE Email IS NULL;   -- Sahil
SELECT Name FROM dbo.Employees WHERE ManagerId IS NULL;   -- Anita
SELECT COUNT(*) FROM dbo.Employees WHERE DeptId IS NOT NULL;   -- 8
```

**Truth tables**

| AND | TRUE | FALSE | UNKNOWN |
| --- | --- | --- | --- |
| **TRUE** | TRUE | FALSE | UNKNOWN |
| **FALSE** | FALSE | FALSE | FALSE |
| **UNKNOWN** | UNKNOWN | FALSE | UNKNOWN |

| OR | TRUE | FALSE | UNKNOWN |
| --- | --- | --- | --- |
| **TRUE** | TRUE | TRUE | TRUE |
| **FALSE** | TRUE | FALSE | UNKNOWN |
| **UNKNOWN** | TRUE | UNKNOWN | UNKNOWN |

`NOT UNKNOWN` is still UNKNOWN.

**Filters silently drop NULLs**

```sql
-- Claims whose approved amount is not zero
SELECT ClaimId, ApprovedAmount FROM dbo.Claims WHERE ApprovedAmount <> 0;
-- 1001  40000.00
-- 1003  30000.00
-- 1005  230000.00
-- 1006  60000.00
-- (pending claims 1002 and 1007 with NULL are missing)

-- Include the NULLs explicitly
SELECT ClaimId, ApprovedAmount FROM dbo.Claims
WHERE ApprovedAmount <> 0 OR ApprovedAmount IS NULL;     -- 6 rows (only 1004 excluded)

-- SQL Server 2022+: NULL-aware comparison
SELECT ClaimId FROM dbo.Claims WHERE ApprovedAmount IS DISTINCT FROM 0;   -- same 6 rows
```

Where NULL behaves differently:

| Place | NULL treatment |
| --- | --- |
| `WHERE`, `ON`, `HAVING` | UNKNOWN is treated as FALSE (row dropped) |
| `CHECK` constraint | UNKNOWN is treated as TRUE (row accepted) |
| `GROUP BY`, `DISTINCT`, `UNION` | All NULLs form one group / one value |
| `ORDER BY` | NULLs sort first in ASC |
| Aggregates (`SUM`, `AVG`, `COUNT(col)`) | NULLs ignored; `COUNT(*)` counts rows |
| UNIQUE constraint | One NULL allowed |

`SET ANSI_NULLS OFF` (which makes `= NULL` work) is deprecated; never rely on it.

## 6. DISTINCT

`DISTINCT` removes duplicate **rows** from the result (all selected columns together).

```sql
SELECT DISTINCT City FROM dbo.Departments ORDER BY City;
-- Delhi
-- Mumbai
-- Pune

SELECT DISTINCT DeptId FROM dbo.Employees;
-- NULL, 1, 2, 3, 4      (5 rows: NULLs are treated as one value)

SELECT DISTINCT DeptId, Salary FROM dbo.Employees WHERE DeptId = 3;
-- 3  82000.00          (Neha and Pooja collapse into one row)

SELECT COUNT(DISTINCT DeptId) FROM dbo.Employees;   -- 4 (NULL ignored by COUNT)
```

- `DISTINCT` applies to the whole select list, not to the first column: `SELECT DISTINCT A, B` is unique on (A, B).
- With `DISTINCT`, every `ORDER BY` column must appear in the select list.
- Reaching for `DISTINCT` to hide duplicates from a bad join is a code smell; fix the join (or use `EXISTS`).
- `DISTINCT` needs a sort or hash: costly on large results.

## 7. ORDER BY

```sql
SELECT Name, DeptId, Salary
FROM dbo.Employees
ORDER BY DeptId ASC, Salary DESC, Name;      -- ASC is the default
-- Sahil  NULL   40000.00     <- NULLs sort first in ascending order
-- Anita  1     150000.00
-- Rohit  1      90000.00
-- Amit   1      75000.00
-- Priya  2      60000.00
-- Neha   3      82000.00     <- tie on Salary broken by Name
-- Pooja  3      82000.00
-- Kabir  4      55000.00
-- Meera  4      48000.00
```

**Ways to refer to sort columns**

```sql
SELECT Name, Salary * 12 AS Annual FROM dbo.Employees ORDER BY Annual DESC;   -- by alias (OK: ORDER BY runs after SELECT)
SELECT Name, Salary FROM dbo.Employees ORDER BY HireDate;                       -- by a column not in the list (OK without DISTINCT)
SELECT Name, Salary FROM dbo.Employees ORDER BY 2 DESC;                         -- by position: works but fragile, avoid
```

**NULLs last.** SQL Server has no `NULLS LAST` keyword; sort by a flag first.

```sql
SELECT Name, DeptId
FROM dbo.Employees
ORDER BY CASE WHEN DeptId IS NULL THEN 1 ELSE 0 END, DeptId, Name;
-- Amit 1, Anita 1, Rohit 1, Priya 2, Neha 3, Pooja 3, Kabir 4, Meera 4, Sahil NULL
```

**Deterministic ordering:** if the ORDER BY columns have ties (Neha and Pooja both earn 82,000), the order between them can change between runs. Add a unique tiebreaker (`EmpId`) whenever results are paged or compared.

**Notes**

- `ORDER BY` is not allowed in views, inline functions, derived tables or subqueries unless `TOP`, `OFFSET` or `FOR XML/JSON` is also used, and even then the outer query's order is not guaranteed. Only the outermost `ORDER BY` guarantees presentation order.
- Sorting follows the collation for strings (`'a'` and `'A'` sort together in a CI collation).

## 8. TOP

`TOP (n)` limits the number of rows returned. Without `ORDER BY`, which rows you get is arbitrary.

```sql
SELECT TOP (3) Name, Salary
FROM dbo.Employees
ORDER BY Salary DESC;
-- Anita  150000.00
-- Rohit   90000.00
-- Neha or Pooja (82000.00): one of the tied rows, not guaranteed which
```

### TOP WITH TIES

Includes all rows that tie with the last row on the ORDER BY columns (ORDER BY is required).

```sql
SELECT TOP (3) WITH TIES Name, Salary
FROM dbo.Employees
ORDER BY Salary DESC;
-- Anita  150000.00
-- Rohit   90000.00
-- Neha    82000.00
-- Pooja   82000.00      <- 4 rows: the tie is kept
```

### TOP PERCENT

```sql
SELECT TOP (25) PERCENT Name, Salary
FROM dbo.Employees
ORDER BY Salary DESC;
-- 9 rows x 25% = 2.25, rounded UP to 3 rows: Anita, Rohit, and one of Neha/Pooja
```

**Other TOP facts**

- Always use parentheses: `TOP (3)`. They are required for variables: `TOP (@n)`.
- `TOP` also works with `INSERT`, `UPDATE`, `DELETE` (picking arbitrary rows; see the DML page for batching).
- `SET ROWCOUNT n` is the deprecated older way; do not use it for DML.

## 9. OFFSET ... FETCH (Paging)

SQL Server 2012+ supports ANSI paging. It requires `ORDER BY`.

```sql
DECLARE @PageNumber INT = 2, @PageSize INT = 3;

SELECT EmpId, Name
FROM dbo.Employees
ORDER BY EmpId
OFFSET (@PageNumber - 1) * @PageSize ROWS
FETCH NEXT @PageSize ROWS ONLY;
-- 4  Priya
-- 5  Neha
-- 6  Kabir
```

| Page | OFFSET | Rows |
| --- | --- | --- |
| 1 | 0 | Anita, Rohit, Amit |
| 2 | 3 | Priya, Neha, Kabir |
| 3 | 6 | Meera, Sahil, Pooja |
| 4 | 9 | (empty) |

```sql
SELECT Name FROM dbo.Employees ORDER BY EmpId OFFSET 7 ROWS;     -- skip only: Sahil, Pooja
-- FETCH FIRST and FETCH NEXT, ROW and ROWS are interchangeable
```

**Paging tips**

- The ORDER BY must be **unique** (add a key as tiebreaker), otherwise rows can repeat or vanish between pages.
- Return the total with `COUNT(*) OVER ()` in the same query if the UI needs it.
- Deep pages are slow: `OFFSET 1000000` still reads and discards a million rows. For large tables use **keyset (seek) paging**: `WHERE EmpId > @LastSeenId ORDER BY EmpId` with `TOP (@PageSize)`.
- `TOP` and `OFFSET` cannot be used in the same query.

| | TOP | OFFSET-FETCH |
| --- | --- | --- |
| Standard | T-SQL only | ANSI |
| Skip rows | No | Yes |
| WITH TIES | Yes | No |
| PERCENT | Yes | No |
| ORDER BY required | No | Yes |
| In UPDATE/DELETE | Yes | No |

## 10. CASE Expressions

`CASE` returns a value based on conditions. It is an **expression**, so it can be used anywhere a value can: `SELECT`, `WHERE`, `ORDER BY`, `GROUP BY`, inside aggregates, `UPDATE SET`.

**Searched CASE** (any condition; first TRUE branch wins)

```sql
SELECT Name, Salary,
       CASE
           WHEN Salary >= 100000 THEN 'High'
           WHEN Salary >=  70000 THEN 'Medium'
           ELSE 'Low'
       END AS Band
FROM dbo.Employees
ORDER BY EmpId;
-- Anita  150000.00  High
-- Rohit   90000.00  Medium
-- Amit    75000.00  Medium
-- Priya   60000.00  Low
-- Neha    82000.00  Medium
-- Kabir   55000.00  Low
-- Meera   48000.00  Low
-- Sahil   40000.00  Low
-- Pooja   82000.00  Medium
```

**Simple CASE** (compare one expression to values with `=`)

```sql
SELECT Name,
       CASE Gender WHEN 'M' THEN 'Male' WHEN 'F' THEN 'Female' ELSE 'Unknown' END AS GenderText
FROM dbo.Patients
WHERE City = 'Pune';
-- Ravi Kumar  Male
-- Kavya Nair  Female
```

Simple CASE cannot test NULL (`CASE Col WHEN NULL` never matches); use `CASE WHEN Col IS NULL THEN ...`.

**No ELSE means ELSE NULL.** Branches are checked in order, so put the most specific condition first. All branches must return compatible types (the result uses the highest-precedence type).

**CASE in ORDER BY: custom sort order**

```sql
SELECT ClaimId, Status
FROM dbo.Claims
ORDER BY CASE Status
             WHEN 'Pending'  THEN 1
             WHEN 'Approved' THEN 2
             WHEN 'Settled'  THEN 3
             ELSE 4
         END,
         ClaimId;
-- 1002  Pending
-- 1007  Pending
-- 1003  Approved
-- 1001  Settled
-- 1005  Settled
-- 1006  Settled
-- 1004  Rejected
```

**CASE inside aggregates: conditional counts (pivot-style)**

```sql
SELECT COUNT(*)                                             AS TotalClaims,
       SUM(CASE WHEN Status = 'Pending' THEN 1 ELSE 0 END)  AS PendingClaims,
       SUM(CASE WHEN Status = 'Settled' THEN Amount END)    AS SettledAmount
FROM dbo.Claims;
-- 7  2  355000.00     (45000 + 250000 + 60000)
```

**CASE in WHERE** works but usually hurts sargability; prefer plain `AND`/`OR` logic. `IIF(cond, a, b)` is shorthand for a two-branch CASE.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- No `ORDER BY` = no guaranteed order. Add a unique tiebreaker for stable results.
- Avoid `SELECT *` in application code: list the columns.
- Precedence: NOT, AND, OR. Use parentheses when mixing AND and OR.
- `BETWEEN` is inclusive on both ends; use half-open ranges for date-times.
- `NOT IN` with a NULL in the list returns no rows; prefer `NOT EXISTS`.
- `LIKE`: `%` any string, `_` one char, `[]` set, `[^]` not in set; `[%]` or `ESCAPE` for literals. Leading `%` prevents index seeks.
- Compare with NULL using `IS NULL` / `IS NOT NULL` (or `IS DISTINCT FROM` in 2022+). WHERE drops UNKNOWN rows.
- `DISTINCT` works on the whole row; NULLs count as one value.
- NULLs sort first ascending; use a CASE in ORDER BY for NULLs last.
- `TOP (n) WITH TIES` keeps ties; `TOP PERCENT` rounds up.
- `OFFSET ... FETCH` needs ORDER BY; use keyset paging for deep pages.
- CASE is an expression; without ELSE it returns NULL.

**Cheat sheet**

```sql
SELECT [DISTINCT] [TOP (n) [PERCENT] [WITH TIES]] col AS alias, expr AS alias
FROM dbo.T AS t
WHERE (a = 1 OR a = 2) AND b <> 'x'
  AND c BETWEEN 10 AND 20             -- inclusive
  AND d IN (1, 2, 3)
  AND e LIKE 'A%'                     -- % _ [abc] [^abc] [a-z]
  AND f IS NULL
  AND dt >= '20250101' AND dt < '20260101'
ORDER BY col1 ASC, col2 DESC, Id      -- unique tiebreaker
OFFSET 20 ROWS FETCH NEXT 10 ROWS ONLY;

-- NULLs last
ORDER BY CASE WHEN c IS NULL THEN 1 ELSE 0 END, c;

-- CASE
CASE WHEN x >= 100 THEN 'High' WHEN x >= 50 THEN 'Mid' ELSE 'Low' END
CASE Status WHEN 'P' THEN 1 WHEN 'A' THEN 2 ELSE 9 END

-- NULL-safe anti-filter
WHERE NOT EXISTS (SELECT 1 FROM dbo.Other o WHERE o.Id = t.Id)
```

**Checklist**

- [ ] Select columns with aliases and computed expressions
- [ ] Explain three reasons to avoid SELECT *
- [ ] Fix an AND/OR precedence bug with parentheses
- [ ] Use BETWEEN, IN and LIKE with all four wildcard forms and ESCAPE
- [ ] Explain why `NOT IN` returns nothing when the list has a NULL, and rewrite with NOT EXISTS
- [ ] Filter NULLs correctly and explain three-valued logic
- [ ] Sort by several columns, by alias, and with NULLs last
- [ ] Use TOP, TOP WITH TIES and TOP PERCENT and predict the row counts
- [ ] Page with OFFSET-FETCH and explain keyset paging
- [ ] Write CASE in SELECT, ORDER BY and inside SUM

**Interview questions (short answers)**

1. **Is the order of rows guaranteed without ORDER BY?** No; only an outer ORDER BY guarantees order.
2. **Why avoid SELECT *?** It reads unnecessary columns, defeats covering indexes, and breaks when the table changes.
3. **What is the precedence of AND and OR?** AND binds tighter than OR; NOT binds tightest.
4. **Is BETWEEN inclusive?** Yes, both ends.
5. **Why does `WHERE Col = NULL` return nothing?** Comparisons with NULL are UNKNOWN; use `IS NULL`.
6. **What is three-valued logic?** SQL conditions evaluate to TRUE, FALSE or UNKNOWN; WHERE keeps only TRUE.
7. **Why can NOT IN return no rows?** If the list contains NULL, `x <> NULL` is UNKNOWN, so the condition is never TRUE; use NOT EXISTS.
8. **What do `%` and `_` mean in LIKE?** `%` is any sequence of characters (including none); `_` is exactly one character.
9. **How do you search for a literal % or _?** Wrap it in brackets (`[%]`) or use an ESCAPE character.
10. **Where do NULLs sort?** First in ascending order, last in descending order.
11. **TOP vs TOP WITH TIES?** WITH TIES also returns rows that tie with the last row on the ORDER BY columns.
12. **How do you implement paging?** `ORDER BY <unique key> OFFSET (@page - 1) * @size ROWS FETCH NEXT @size ROWS ONLY`, or keyset paging for large offsets.
13. **Can you use a column alias in WHERE? In ORDER BY?** Not in WHERE (evaluated before SELECT); yes in ORDER BY.
14. **Simple vs searched CASE?** Simple compares one expression to values with equality; searched evaluates arbitrary Boolean conditions in order.
15. **What is a sargable predicate?** One that lets SQL Server use an index seek, typically with the column not wrapped in a function or expression.
