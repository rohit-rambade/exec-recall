# Views

A view is a saved `SELECT` that you can query like a table. This page covers creating and changing views, why teams use them, the rules for updating data through a view, `WITH CHECK OPTION`, `SCHEMABINDING` and `ENCRYPTION`, indexed (materialized) views, the ORDER BY gotcha, reading view definitions, and how views compare with tables, CTEs and functions. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. What a View Is

A view is a **named query stored in the database**. It holds no data of its own (except indexed views): every time you select from it, SQL Server expands the view's definition into your query and runs it against the base tables.

```sql
CREATE VIEW dbo.vw_ClaimDetails
AS
SELECT c.ClaimId,
       pt.Name     AS Patient,
       p.PolicyNo,
       h.Name      AS Hospital,
       c.ClaimDate,
       c.Amount,
       c.ApprovedAmount,
       c.Status
FROM dbo.Claims    c
JOIN dbo.Policies  p  ON p.PolicyId   = c.PolicyId
JOIN dbo.Patients  pt ON pt.PatientId = p.PatientId
JOIN dbo.Hospitals h  ON h.HospitalId = c.HospitalId;
GO
```

Now the four-table join is one name:

```sql
SELECT Patient, COUNT(*) AS Claims, SUM(Amount) AS Claimed
FROM dbo.vw_ClaimDetails
GROUP BY Patient
ORDER BY Claimed DESC;
```

```text
Patient      Claims  Claimed
-----------  ------  ---------
Arjun Mehta  2       310000.00
Ravi Kumar   2       165000.00
Sunita Shah  2       115000.00
Kavya Nair   1       15000.00
```

```mermaid
flowchart LR
    Q["SELECT ... FROM vw_ClaimDetails"] --> X[Optimizer expands view definition]
    X --> T1[Claims]
    X --> T2[Policies]
    X --> T3[Patients]
    X --> T4[Hospitals]
```

**Rules for the view's SELECT**

- `CREATE VIEW` must be the **only statement in its batch** (put `GO` before and after in scripts).
- Every column needs a **unique name**: alias expressions and duplicate names (`c.Name`, `h.Name`).
- No `ORDER BY` unless `TOP`, `OFFSET` or `FOR XML` is also used (section 5).
- No `INTO`, no `OPTION` clause, no references to temp tables or table variables, no parameters or variables.
- Up to 1,024 columns. A view can reference other views (nesting up to 32 levels, but keep it shallow).
- Always use **two-part names** (`dbo.Claims`): required for schemabound and indexed views, and good practice anyway.

You can also list column names after the view name: `CREATE VIEW dbo.vw_X (Id, PatientName) AS SELECT ...`.

## 2. CREATE, ALTER, CREATE OR ALTER and DROP

```sql
-- Change a view (keeps permissions granted on it)
ALTER VIEW dbo.vw_ClaimDetails
AS
SELECT c.ClaimId, pt.Name AS Patient, h.Name AS Hospital, c.Amount, c.Status
FROM dbo.Claims c
JOIN dbo.Policies  p  ON p.PolicyId   = c.PolicyId
JOIN dbo.Patients  pt ON pt.PatientId = p.PatientId
JOIN dbo.Hospitals h  ON h.HospitalId = c.HospitalId;
GO

-- Create if missing, alter if it exists (SQL Server 2016 SP1+): best for deployment scripts
CREATE OR ALTER VIEW dbo.vw_EmployeeDirectory
AS
SELECT e.EmpId, e.Name, d.Name AS Dept, e.Email
FROM dbo.Employees e
LEFT JOIN dbo.Departments d ON d.DeptId = e.DeptId;
GO

-- Remove
DROP VIEW IF EXISTS dbo.vw_EmployeeDirectory;     -- IF EXISTS: SQL Server 2016+
```

| Command | Effect on permissions | Fails if |
| --- | --- | --- |
| `CREATE VIEW` | New object, no grants yet | View exists |
| `ALTER VIEW` | Kept | View missing |
| `CREATE OR ALTER VIEW` | Kept when altering | Never for existence (2016 SP1+) |
| `DROP` + `CREATE` | **Lost**, must re-grant | — |

Do not rename views with `sp_rename`: the stored definition (`sys.sql_modules`) keeps the old name. Drop and recreate instead.

## 3. Why Use Views

**1. Simplicity and reuse.** Hide joins and calculations behind one name; every report uses the same logic.

**2. Security (column- and row-level).** Users can be given `SELECT` on a view without any permission on the base tables. Because the view and tables have the same owner (`dbo`), SQL Server skips the permission check on the tables (**ownership chaining**).

```sql
-- Directory without salaries
CREATE OR ALTER VIEW dbo.vw_EmployeeDirectory
AS
SELECT e.EmpId, e.Name, d.Name AS Dept, e.Email
FROM dbo.Employees e
LEFT JOIN dbo.Departments d ON d.DeptId = e.DeptId;
GO

-- Pune staff only (row filter)
CREATE OR ALTER VIEW dbo.vw_PuneEmployees
AS
SELECT e.EmpId, e.Name, d.Name AS Dept
FROM dbo.Employees e
JOIN dbo.Departments d ON d.DeptId = e.DeptId
WHERE d.City = 'Pune';
GO

-- GRANT SELECT ON dbo.vw_EmployeeDirectory TO ReportingRole;   -- no grant on dbo.Employees needed

SELECT Name, Dept FROM dbo.vw_PuneEmployees ORDER BY EmpId;
-- Anita IT | Rohit IT | Amit IT | Neha Finance | Pooja Finance
```

**3. Abstraction / backward compatibility.** If a table is split or renamed, a view with the old name and shape keeps old applications and reports working.

**4. Consistent business rules.** "Active policy" or "open claim" is defined once.

For per-user row filtering, SQL Server 2016+ also offers **Row-Level Security** (security policies) and **Dynamic Data Masking**; views remain the simplest, most portable option.

**Downsides:** views on views on views become slow and hard to debug (the optimizer must untangle everything, and unused joins are not always removed); a view cannot take parameters (use an inline table-valued function); and `SELECT *` views go stale (section 10).

## 4. Updatable Views

You can `INSERT`, `UPDATE` and `DELETE` through a view if SQL Server can map each change to **exactly one base table**.

**A view is updatable when**

- The modification affects columns from **only one** base table (the view may join several).
- The columns being changed are plain table columns, not derived: no aggregates, expressions (`Salary * 12`), or computed results.
- The view has no `GROUP BY`, `HAVING`, `DISTINCT`, `PIVOT`/`UNPIVOT`, `TOP` with `WITH CHECK OPTION`, or set operators (`UNION` etc., except partitioned views).
- For `INSERT`: every base-table column not in the view must allow NULL or have a default.
- For `DELETE`: the view must reference exactly one table in `FROM`.

```sql
BEGIN TRAN;

-- OK: changes only Employees columns
UPDATE dbo.vw_EmployeeDirectory
SET Email = 'sahil@example.com'
WHERE EmpId = 8;                                  -- (1 row affected)

-- Fails: Dept comes from Departments, Name from Employees
UPDATE dbo.vw_EmployeeDirectory
SET Name = 'Sahil K', Dept = 'Ops'
WHERE EmpId = 8;
-- Msg 4405: View or function 'dbo.vw_EmployeeDirectory' is not updatable because
-- the modification affects multiple base tables.

ROLLBACK;
```

```sql
CREATE OR ALTER VIEW dbo.vw_DeptHeadcount
AS
SELECT DeptId, COUNT(*) AS Headcount FROM dbo.Employees GROUP BY DeptId;
GO
UPDATE dbo.vw_DeptHeadcount SET Headcount = 10 WHERE DeptId = 1;
-- Msg 4403: Cannot update the view or function 'dbo.vw_DeptHeadcount' because it contains
-- aggregates, or a DISTINCT or GROUP BY clause, or PIVOT or UNPIVOT operator.
```

**INSTEAD OF triggers** make any view updatable: the trigger receives the `inserted`/`deleted` rows and writes to the base tables itself. Useful when a legacy app writes to a view that now spans two tables.

## 5. The ORDER BY in Views Gotcha

```sql
CREATE VIEW dbo.vw_SortedEmployees
AS
SELECT EmpId, Name, Salary FROM dbo.Employees
ORDER BY Salary DESC;
-- Msg 1033: The ORDER BY clause is invalid in views, inline functions, derived tables,
-- subqueries, and common table expressions, unless TOP, OFFSET or FOR XML is also specified.
```

The old workaround compiles but **does not sort**:

```sql
CREATE VIEW dbo.vw_SortedEmployees
AS
SELECT TOP (100) PERCENT EmpId, Name, Salary
FROM dbo.Employees
ORDER BY Salary DESC;          -- the optimizer ignores this ORDER BY (since SQL Server 2005)
GO
SELECT * FROM dbo.vw_SortedEmployees;   -- order NOT guaranteed
```

A view is a set, and sets have no order. In a view, `ORDER BY` only decides **which** rows `TOP` picks (e.g. `TOP (3) ... ORDER BY Salary DESC` returns Anita, Rohit and one of Neha/Pooja), not the order you receive them in. **Always put `ORDER BY` in the outer query** that selects from the view.

## 6. WITH CHECK OPTION

Without it, you can insert or update rows through a view so that they **no longer satisfy the view's WHERE** and vanish from it. `WITH CHECK OPTION` rejects such changes.

```sql
CREATE OR ALTER VIEW dbo.vw_ITEmployees
AS
SELECT EmpId, Name, DeptId, ManagerId, Salary, HireDate, Email
FROM dbo.Employees
WHERE DeptId = 1
WITH CHECK OPTION;
GO

BEGIN TRAN;

UPDATE dbo.vw_ITEmployees SET Salary = Salary + 1000 WHERE EmpId = 3;   -- OK: Amit stays in IT

UPDATE dbo.vw_ITEmployees SET DeptId = 2 WHERE EmpId = 3;              -- moves Amit out of IT
-- Msg 550: The attempted insert or update failed because the target view either specifies
-- WITH CHECK OPTION or spans a view that specifies WITH CHECK OPTION and one or more rows
-- resulting from the operation did not qualify under the CHECK OPTION constraint.

INSERT INTO dbo.vw_ITEmployees (EmpId, Name, DeptId, ManagerId, Salary, HireDate)
VALUES (10, 'Test', 2, 1, 50000, '2025-01-01');                        -- HR row via IT view
-- Msg 550 (same error)

ROLLBACK;
```

| | Without CHECK OPTION | With CHECK OPTION |
| --- | --- | --- |
| Update moves row outside view filter | Allowed; row disappears from view | Error 550 |
| Insert row that does not match filter | Allowed; invisible through view | Error 550 |
| Changes that keep the row visible | Allowed | Allowed |

It applies to modifications made **through this view** (and views built on it); direct changes to the base table are not checked. For rules that must always hold, use a `CHECK` constraint or trigger on the table.

## 7. WITH SCHEMABINDING

`SCHEMABINDING` ties the view to the exact definition of the tables it uses. The referenced tables and columns **cannot be dropped or altered** in a way that would break the view while it exists.

```sql
CREATE OR ALTER VIEW dbo.vw_PolicySummary
WITH SCHEMABINDING
AS
SELECT p.PolicyId, p.PolicyNo, p.SumInsured, pt.Name AS Patient
FROM dbo.Policies p                     -- two-part names are required
JOIN dbo.Patients pt ON pt.PatientId = p.PatientId;   -- no SELECT * allowed
GO

ALTER TABLE dbo.Policies DROP COLUMN SumInsured;
-- Msg 5074: The object 'vw_PolicySummary' is dependent on column 'SumInsured'.
-- Msg 4922: ALTER TABLE DROP COLUMN SumInsured failed because one or more objects access this column.

DROP TABLE dbo.Patients;
-- Msg 3729: Cannot DROP TABLE 'dbo.Patients' because it is being referenced by object 'vw_PolicySummary'.
```

**Requirements:** two-part names for every object, no `SELECT *`, referenced objects in the same database, and referenced views/functions must also be schemabound.

**Why use it**

- Required for **indexed views** (and for indexing computed columns that call user functions).
- Prevents accidental breaking changes: a deploy that drops a column fails loudly instead of breaking reports at run time.
- Schemabound scalar functions can be marked deterministic, which can help the optimizer.

**Cost:** to change a referenced table you must first alter the view to remove the binding (or drop it), then recreate it.

## 8. WITH ENCRYPTION

`WITH ENCRYPTION` obfuscates the view's definition in the system catalog.

```sql
CREATE OR ALTER VIEW dbo.vw_SecretFormula
WITH ENCRYPTION
AS
SELECT EmpId, Salary * 1.18 AS CostToCompany FROM dbo.Employees;
GO

EXEC sp_helptext 'dbo.vw_SecretFormula';
-- The text for object 'dbo.vw_SecretFormula' is encrypted.

SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.vw_SecretFormula'));   -- NULL
```

**Points**

- It is **obfuscation, not real security**: tools using the Dedicated Admin Connection can recover the text.
- You lose the ability to script, compare or debug the view from the database; keep the source in version control.
- Encrypted views cannot be published as part of replication.
- Combine with `SCHEMABINDING` if needed: `WITH SCHEMABINDING, ENCRYPTION`.

Use it rarely, mainly for vendors shipping a database to customers.

## 9. Indexed (Materialized) Views

A normal view stores no data. Creating a **unique clustered index** on a view **materializes** it: the result is stored on disk like a table and SQL Server keeps it in sync on every insert, update and delete in the base tables.

```sql
CREATE OR ALTER VIEW dbo.vw_HospitalClaimTotals
WITH SCHEMABINDING
AS
SELECT c.HospitalId,
       COUNT_BIG(*)  AS ClaimCount,     -- required with GROUP BY
       SUM(c.Amount) AS TotalAmount     -- Amount is NOT NULL, so SUM is allowed
FROM dbo.Claims AS c
GROUP BY c.HospitalId;
GO

CREATE UNIQUE CLUSTERED INDEX IX_vw_HospitalClaimTotals
    ON dbo.vw_HospitalClaimTotals (HospitalId);
GO

SELECT HospitalId, ClaimCount, TotalAmount
FROM dbo.vw_HospitalClaimTotals WITH (NOEXPAND)
ORDER BY HospitalId;
-- 1  3  145000.00
-- 2  2  150000.00
-- 3  2  310000.00
```

**Requirements (the common ones)**

| Area | Rule |
| --- | --- |
| Definition | `WITH SCHEMABINDING`; two-part names; deterministic expressions only |
| First index | Must be `UNIQUE CLUSTERED`; nonclustered indexes can be added afterwards |
| Aggregation | With `GROUP BY` you must include `COUNT_BIG(*)`; `SUM` only on non-nullable expressions; **no** `AVG`, `MIN`, `MAX`, `STDEV`, `COUNT(*)`, `COUNT(DISTINCT)` |
| Not allowed | `OUTER` joins, `APPLY`, subqueries, `UNION`, `DISTINCT`, `TOP`, `ORDER BY`, `*`, CTEs, other views that are not schemabound, self-joins, `PIVOT`, window functions, `text`/`ntext`/`image` columns |
| SET options | `ANSI_NULLS`, `QUOTED_IDENTIFIER` ON when the view is created; `ANSI_PADDING`, `ANSI_WARNINGS`, `ARITHABORT`, `CONCAT_NULL_YIELDS_NULL` ON and `NUMERIC_ROUNDABORT` OFF for sessions that modify the base tables |

Get `AVG` by storing `SUM` and `COUNT_BIG` and dividing in the query.

**Edition behaviour**

- **Enterprise / Developer / Azure SQL:** the optimizer can automatically use an indexed view even for queries that reference only the base tables.
- **Standard and others:** the index is used only if you query the view with `WITH (NOEXPAND)`. Add `NOEXPAND` anyway; it also makes SQL Server use the view's statistics.

**Trade-offs**

| Pros | Cons |
| --- | --- |
| Expensive joins/aggregations precomputed; reads become seeks | Every write to base tables also updates the view (slower inserts/updates, more locking) |
| Great for reporting on slowly changing data | Extra storage |
| Can be indexed further with nonclustered indexes | Many restrictions; schema changes require dropping the view |

Best for read-heavy aggregates on tables with relatively few writes. Avoid on hot OLTP tables where the same aggregate row is updated by many concurrent transactions (it becomes a blocking hotspot).

## 10. Viewing and Maintaining View Definitions

```sql
EXEC sp_helptext 'dbo.vw_ClaimDetails';                       -- text, split into lines

SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.vw_ClaimDetails'));    -- whole text as one value

SELECT v.name, m.definition, m.is_schema_bound
FROM sys.views v
JOIN sys.sql_modules m ON m.object_id = v.object_id;           -- all views

SELECT * FROM INFORMATION_SCHEMA.VIEWS;                        -- ANSI catalog view (text truncated at 4000)

-- What does the view depend on?
SELECT referenced_schema_name, referenced_entity_name
FROM sys.dm_sql_referenced_entities('dbo.vw_ClaimDetails', 'OBJECT');
-- dbo Claims | dbo Hospitals | dbo Patients | dbo Policies (plus column rows)

-- What depends on a table?
SELECT referencing_schema_name, referencing_entity_name
FROM sys.dm_sql_referencing_entities('dbo.Claims', 'OBJECT');
```

In SSMS: right-click the view → *Script View as* → *CREATE To*. `sp_depends` is deprecated; use the DMVs above.

**The `SELECT *` staleness problem**

A view's column list is fixed when it is created. If the table changes later, a non-schemabound `SELECT *` view does not pick up the change and can even show data under the wrong column names.

```sql
CREATE TABLE dbo.DemoDept (Id INT, Name VARCHAR(50));
GO
CREATE VIEW dbo.vw_DemoDept AS SELECT * FROM dbo.DemoDept;
GO
ALTER TABLE dbo.DemoDept ADD City VARCHAR(50);
SELECT * FROM dbo.vw_DemoDept;          -- still only Id, Name

EXEC sp_refreshview 'dbo.vw_DemoDept';  -- refresh metadata
SELECT * FROM dbo.vw_DemoDept;          -- Id, Name, City

DROP VIEW dbo.vw_DemoDept;
DROP TABLE dbo.DemoDept;
```

List columns explicitly in views, and run `sp_refreshview` (or `sp_refreshsqlmodule`) on dependent views after table changes.

## 11. View vs Table vs CTE vs Function

| | Table | View | Indexed view | CTE | Inline TVF | Multi-statement TVF |
| --- | --- | --- | --- | --- | --- | --- |
| Stores data | Yes | No | Yes | No | No | Temp result per call |
| Persists as object | Yes | Yes | Yes | No (one statement) | Yes | Yes |
| Parameters | — | No | No | No (can use variables) | **Yes** | Yes |
| Updatable | Yes | Often (one base table) | Yes (through base tables) | Often | Often | No |
| Optimizer inlines it | — | Yes | Can read stored result | Yes | Yes | No (fixed estimates; 2017+ interleaved execution helps) |
| Can be indexed | Yes | No | Yes | No | No | Only declared keys |
| Typical use | Storage | Reusable query, security | Precomputed aggregates | Readable one-off query, recursion | "View with parameters" | Complex procedural logic |

**A view with a parameter = inline table-valued function**

```sql
CREATE OR ALTER FUNCTION dbo.fn_EmployeesByDept (@DeptId INT)
RETURNS TABLE
AS
RETURN
    SELECT EmpId, Name, Salary
    FROM dbo.Employees
    WHERE DeptId = @DeptId;
GO

SELECT * FROM dbo.fn_EmployeesByDept(3);    -- 5 Neha 82000.00 | 9 Pooja 82000.00
```

Inline TVFs are expanded like views, so they perform the same. Prefer them over multi-statement TVFs.

**Partitioned views** (`UNION ALL` of tables with non-overlapping `CHECK` constraints, e.g. one table per year) are an older technique that still works; table partitioning is the modern replacement.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A view is a stored `SELECT`; it holds no data unless it is indexed.
- `CREATE VIEW` must be alone in its batch; columns must have unique names.
- Use `CREATE OR ALTER` (2016 SP1+) to keep permissions; drop and recreate loses them.
- Views give column and row security through ownership chaining, and simplify queries.
- A view is updatable when each modification touches one base table and only plain columns; otherwise use an `INSTEAD OF` trigger.
- `WITH CHECK OPTION` blocks inserts/updates through the view that would make rows disappear from it (error 550).
- `WITH SCHEMABINDING` prevents breaking changes to referenced tables and is required for indexed views.
- `WITH ENCRYPTION` hides the definition but is not strong security.
- Indexed views: schemabound, unique clustered index first, `COUNT_BIG(*)` with `GROUP BY`, no outer joins/`AVG`/`MIN`/`MAX`; use `WITH (NOEXPAND)` outside Enterprise.
- `ORDER BY` in a view is invalid unless `TOP`/`OFFSET`/`FOR XML`, and even then the outer result is not sorted.
- Avoid `SELECT *` in views; use `sp_refreshview` after table changes.
- Views cannot take parameters; use an inline table-valued function.

**Cheat sheet**

```sql
CREATE OR ALTER VIEW dbo.vw_Name
WITH SCHEMABINDING            -- optional: , ENCRYPTION
AS
SELECT t.Col1, t.Col2
FROM dbo.SomeTable AS t
WHERE t.Col3 = 1
WITH CHECK OPTION;            -- optional
GO

ALTER VIEW dbo.vw_Name AS SELECT ...;
DROP VIEW IF EXISTS dbo.vw_Name;

-- Indexed view
CREATE VIEW dbo.vw_Totals WITH SCHEMABINDING AS
SELECT HospitalId, COUNT_BIG(*) AS Cnt, SUM(Amount) AS Total
FROM dbo.Claims GROUP BY HospitalId;
GO
CREATE UNIQUE CLUSTERED INDEX IX_vw_Totals ON dbo.vw_Totals (HospitalId);
SELECT * FROM dbo.vw_Totals WITH (NOEXPAND);

-- Inspect
EXEC sp_helptext 'dbo.vw_Name';
SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.vw_Name'));
EXEC sp_refreshview 'dbo.vw_Name';
```

**Checklist**

- [ ] Create `vw_ClaimDetails` over four tables and query it with `GROUP BY`
- [ ] Explain CREATE vs ALTER vs CREATE OR ALTER and their effect on permissions
- [ ] Use a view to hide salaries and filter to Pune staff
- [ ] Update through a view and reproduce errors 4405 and 4403
- [ ] Reproduce error 550 with `WITH CHECK OPTION`
- [ ] Show that `SCHEMABINDING` blocks `DROP COLUMN`
- [ ] Build an indexed view with `COUNT_BIG(*)` and query it with `NOEXPAND`
- [ ] Explain why `TOP 100 PERCENT ... ORDER BY` in a view does not sort
- [ ] Retrieve a view's definition with `sp_helptext` and `OBJECT_DEFINITION`

**Interview questions (short answers)**

1. **What is a view?** A stored SELECT query that behaves like a virtual table; it stores no data unless indexed.
2. **Why use views?** To simplify complex queries, restrict access to columns/rows, keep business logic consistent, and provide a stable interface when tables change.
3. **Can you update data through a view?** Yes, if the change affects only one base table and plain columns, with no aggregates, DISTINCT or GROUP BY; otherwise use an INSTEAD OF trigger.
4. **What does WITH CHECK OPTION do?** Rejects inserts and updates through the view that would produce rows not visible through the view.
5. **What is SCHEMABINDING?** It binds the view to the referenced table schema so those tables/columns cannot be dropped or altered in a breaking way; required for indexed views.
6. **What is an indexed view?** A view with a unique clustered index whose result is stored and maintained automatically; a materialized view.
7. **Main requirements for an indexed view?** SCHEMABINDING, two-part names, deterministic expressions, COUNT_BIG(*) with GROUP BY, no outer joins, subqueries, AVG/MIN/MAX, and a unique clustered index first.
8. **What is NOEXPAND?** A table hint that forces the optimizer to use the indexed view's stored data; needed outside Enterprise edition.
9. **Can a view have ORDER BY?** Only with TOP, OFFSET or FOR XML, and even then the final output order is not guaranteed; sort in the outer query.
10. **Can a view take parameters?** No. Use an inline table-valued function.
11. **View vs table?** A table stores data; a view stores a query that runs against tables each time it is used.
12. **View vs CTE?** A view is a permanent database object usable by many queries; a CTE exists only within one statement.
13. **How do you see a view's definition?** `sp_helptext`, `OBJECT_DEFINITION(OBJECT_ID(...))`, or `sys.sql_modules`.
14. **What is WITH ENCRYPTION?** It obfuscates the view text in the catalog; not true security, and you must keep the source elsewhere.
15. **Why avoid SELECT * in views?** The column list is fixed at creation, so later table changes are not reflected until `sp_refreshview`, and columns can be misaligned.
