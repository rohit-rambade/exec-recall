# Inserting, Updating & Deleting Data (DML)

Data Manipulation Language changes the rows in your tables. This page covers every form of INSERT, IDENTITY_INSERT, UPDATE and DELETE with joins, TRUNCATE, the OUTPUT clause, MERGE for upserts (and its caveats), and the habits that stop an UPDATE without a WHERE from ruining your day.

All examples run against the sample database (see "Sample Database"). Many wrap changes in `BEGIN TRAN ... ROLLBACK` so the seed data stays intact; reset with the script on that page if needed.

## 1. INSERT

The inserts in this section are not rolled back; rerun the reset and seed scripts from "Sample Database" afterwards.

### Single row with a column list

```sql
INSERT INTO dbo.Departments (DeptId, Name, City)
VALUES (6, 'Audit', 'Delhi');
-- (1 row affected)
```

**Always list the columns.** Without a list, values must match every column in table order; adding a column later breaks the statement or, worse, puts values in the wrong columns.

```sql
INSERT INTO dbo.Departments VALUES (7, 'Pune', 'Risk');     -- works, but Name='Pune', City='Risk'!
```

Columns you leave out get their DEFAULT, NULL, an IDENTITY value or a computed value. If an omitted column is NOT NULL with no default, the insert fails.

```sql
INSERT INTO dbo.Employees (EmpId, Name, Salary, HireDate)       -- DeptId, ManagerId, Email -> NULL
VALUES (10, 'Vikram', 52000, '2025-06-01');
```

### Multiple rows (table value constructor, SQL Server 2008+)

```sql
INSERT INTO dbo.Hospitals (HospitalId, Name, City) VALUES
(5, 'Hope Clinic',  'Delhi'),
(6, 'Green Valley', 'Mumbai');
-- (2 rows affected)
```

It is one statement, so it is atomic: if any row fails a constraint, none are inserted. The limit is **1,000 rows** per `VALUES` list; for more, use `INSERT ... SELECT`, multiple statements, or bulk tools (`BULK INSERT`, `bcp`, `SqlBulkCopy`).

### INSERT ... SELECT

Copy rows from a query into an **existing** table (use `SELECT INTO` to create a new one).

```sql
CREATE TABLE dbo.ClaimsArchive (
    ClaimId  INT           NOT NULL PRIMARY KEY,
    PolicyId INT           NOT NULL,
    Amount   DECIMAL(12,2) NOT NULL,
    Status   VARCHAR(10)   NOT NULL,
    ArchivedAt DATETIME2(0) NOT NULL DEFAULT SYSDATETIME()
);

INSERT INTO dbo.ClaimsArchive (ClaimId, PolicyId, Amount, Status)
SELECT ClaimId, PolicyId, Amount, Status
FROM dbo.Claims
WHERE Status = 'Settled';
-- (3 rows affected): 1001, 1005, 1006
```

### INSERT ... EXEC

Capture a stored procedure's result set:

```sql
CREATE TABLE #Who (spid SMALLINT, ecid SMALLINT, status NCHAR(30), loginame NCHAR(128),
                   hostname NCHAR(128), blk CHAR(5), dbname NCHAR(128), cmd NCHAR(16), request_id INT);
INSERT INTO #Who EXEC sp_who;
```

### Default values

```sql
CREATE TABLE #Log (Id INT IDENTITY PRIMARY KEY, At DATETIME2(0) DEFAULT SYSDATETIME());
INSERT INTO #Log DEFAULT VALUES;            -- every column gets its default / identity
INSERT INTO #Log (At) VALUES (DEFAULT);     -- DEFAULT keyword for one column
```

## 2. IDENTITY_INSERT

By default you cannot supply a value for an IDENTITY column. `SET IDENTITY_INSERT` allows it temporarily, for example when migrating data and keeping the original ids.

```sql
CREATE TABLE dbo.Tickets (
    TicketId INT IDENTITY(1,1) PRIMARY KEY,
    Title    VARCHAR(50) NOT NULL
);

INSERT INTO dbo.Tickets (TicketId, Title) VALUES (50, 'Imported');
-- ERROR: Cannot insert explicit value for identity column in table 'Tickets' when IDENTITY_INSERT is set to OFF.

SET IDENTITY_INSERT dbo.Tickets ON;
INSERT INTO dbo.Tickets (TicketId, Title) VALUES (50, 'Imported');   -- column list is mandatory
SET IDENTITY_INSERT dbo.Tickets OFF;

INSERT INTO dbo.Tickets (Title) VALUES ('New');
SELECT TicketId, Title FROM dbo.Tickets;
-- 50  Imported
-- 51  New          (identity continues after the highest value inserted)
```

**Rules:** only one table per session can have `IDENTITY_INSERT ON` at a time; you need ALTER permission on the table; it does not check for duplicates unless the column has a PK/UNIQUE constraint; always turn it OFF again.

## 3. UPDATE

### UPDATE with WHERE

```sql
BEGIN TRAN;

UPDATE dbo.Employees
SET Salary = Salary * 1.10
WHERE DeptId = 3;                         -- Finance
-- (2 rows affected)

SELECT Name, Salary FROM dbo.Employees WHERE DeptId = 3;
-- Neha   90200.00
-- Pooja  90200.00

ROLLBACK;
```

**Without a WHERE clause, every row is updated.** That is the classic production incident.

**Several columns at once, and all right-hand sides see the OLD values:**

```sql
BEGIN TRAN;
UPDATE dbo.Claims
SET ApprovedAmount = Amount,
    Status         = 'Approved'
WHERE ClaimId = 1007;
-- ApprovedAmount = 15000, Status = 'Approved'
ROLLBACK;

-- Swap two columns in one statement works, because both read the pre-update row
-- UPDATE T SET A = B, B = A;
```

**Compound operators:** `SET Salary += 5000`, `-=`, `*=`, `/=`.

**Variables in UPDATE:** `UPDATE ... SET @x = Col = Col + 1` sets both (rarely needed; `OUTPUT` is clearer).

### UPDATE with a JOIN (T-SQL `FROM` syntax)

Use another table to decide which rows to update or to supply the new values. The table after `UPDATE` can be the **alias** used in `FROM`.

```sql
-- 5% raise for everyone in a Pune department
BEGIN TRAN;

UPDATE e
SET e.Salary = e.Salary * 1.05
FROM dbo.Employees AS e
JOIN dbo.Departments AS d ON d.DeptId = e.DeptId
WHERE d.City = 'Pune';
-- (5 rows affected): Anita, Rohit, Amit (IT) and Neha, Pooja (Finance)

SELECT Name, Salary FROM dbo.Employees WHERE DeptId IN (1, 3) ORDER BY EmpId;
-- Anita  157500.00
-- Rohit   94500.00
-- Amit    78750.00
-- Neha    86100.00
-- Pooja   86100.00

ROLLBACK;
```

**Values from another table:** approve pending claims at the claimed amount, but never more than the policy's sum insured.

```sql
BEGIN TRAN;

UPDATE c
SET c.ApprovedAmount = IIF(c.Amount > p.SumInsured, p.SumInsured, c.Amount),
    c.Status         = 'Approved'
FROM dbo.Claims AS c
JOIN dbo.Policies AS p ON p.PolicyId = c.PolicyId
WHERE c.Status = 'Pending';
-- (2 rows affected)
-- 1002: Amount 120000, SumInsured 500000 -> ApprovedAmount 120000
-- 1007: Amount  15000, SumInsured 200000 -> ApprovedAmount  15000

ROLLBACK;
```

**Join pitfall:** if the join matches **several** source rows for one target row, SQL Server updates the row once with an **arbitrary** matching value, with no error. Make sure the join is one-to-one for the target, or aggregate first.

**ANSI alternative** (correlated subquery, portable but often longer):

```sql
UPDATE dbo.Claims
SET Status = 'Rejected'
WHERE PolicyId IN (SELECT PolicyId FROM dbo.Policies WHERE EndDate < ClaimDate);   -- none here
```

**Updating through a CTE** is another clean pattern, especially with `TOP` or window functions:

```sql
BEGIN TRAN;
WITH Lowest AS (
    SELECT TOP (2) Salary FROM dbo.Employees ORDER BY Salary
)
UPDATE Lowest SET Salary += 2000;     -- Sahil 40000 -> 42000, Meera 48000 -> 50000
ROLLBACK;
```

## 4. DELETE

```sql
BEGIN TRAN;
DELETE FROM dbo.Claims WHERE Status = 'Rejected';   -- (1 row affected): 1004
ROLLBACK;
```

`FROM` after `DELETE` is optional (`DELETE dbo.Claims WHERE ...`). As with UPDATE, **no WHERE means every row**.

### DELETE with a JOIN

Delete claims that belong to expired policies (ended before 2025):

```sql
BEGIN TRAN;

DELETE c
FROM dbo.Claims AS c
JOIN dbo.Policies AS p ON p.PolicyId = c.PolicyId
WHERE p.EndDate < '2025-01-01';
-- (2 rows affected): 1005, 1006 (POL-1003 ended 2024-12-31)

ROLLBACK;
```

Equivalent with `EXISTS` (ANSI):

```sql
DELETE FROM dbo.Claims
WHERE EXISTS (SELECT 1 FROM dbo.Policies p
              WHERE p.PolicyId = Claims.PolicyId AND p.EndDate < '2025-01-01');
```

**Foreign keys:** you cannot delete a parent row that still has children (unless the FK has `ON DELETE CASCADE`/`SET NULL`). Delete children first:

```sql
DELETE FROM dbo.Policies WHERE PolicyId = 3;
-- ERROR: The DELETE statement conflicted with the REFERENCE constraint ... table "dbo.Claims", column 'PolicyId'.
```

**Deleting duplicates** (keep one row per group) with a CTE and `ROW_NUMBER`:

```sql
WITH d AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY Name, City ORDER BY HospitalId) AS rn
    FROM dbo.Hospitals
)
DELETE FROM d WHERE rn > 1;      -- (0 rows affected) in the sample data: no duplicates
```

## 5. TRUNCATE TABLE

```sql
TRUNCATE TABLE dbo.ClaimsArchive;     -- removes all 3 rows instantly
```

- Removes **all** rows; no `WHERE` (SQL Server 2016+ can truncate specific partitions: `WITH (PARTITIONS (2, 4))`).
- Deallocates pages instead of logging each row: very fast.
- **Resets IDENTITY** to the seed.
- Does not fire DELETE triggers.
- Not allowed on a table **referenced by a foreign key** (`TRUNCATE TABLE dbo.Departments` fails even if you would empty the children first).
- Can be rolled back inside a transaction.

See the "Creating Databases & Tables" page for the full DELETE vs TRUNCATE vs DROP table.

## 6. The OUTPUT Clause

`OUTPUT` returns the rows affected by INSERT, UPDATE, DELETE or MERGE, using two virtual tables:

| Statement | `inserted` | `deleted` |
| --- | --- | --- |
| INSERT | New rows | Not available |
| DELETE | Not available | Removed rows |
| UPDATE | Values **after** | Values **before** |
| MERGE | After (insert/update) | Before (update/delete) |

```sql
-- Get identity values of a multi-row insert
INSERT INTO dbo.Tickets (Title)
OUTPUT inserted.TicketId, inserted.Title
VALUES ('Login issue'), ('Claim stuck');
-- 52  Login issue
-- 53  Claim stuck

-- Before and after for an update
BEGIN TRAN;
UPDATE dbo.Employees
SET Salary = Salary + 5000
OUTPUT inserted.EmpId, inserted.Name, deleted.Salary AS OldSalary, inserted.Salary AS NewSalary
WHERE DeptId = 4;
-- 6  Kabir  55000.00  60000.00
-- 7  Meera  48000.00  53000.00
ROLLBACK;

-- See what was deleted
BEGIN TRAN;
DELETE FROM dbo.Claims
OUTPUT deleted.ClaimId, deleted.Status
WHERE ApprovedAmount IS NULL;
-- 1002  Pending
-- 1007  Pending
ROLLBACK;
```

**OUTPUT INTO** a table (an audit log, or a table variable for later steps):

```sql
DECLARE @Changed TABLE (ClaimId INT, OldStatus VARCHAR(10), NewStatus VARCHAR(10));

BEGIN TRAN;
UPDATE dbo.Claims
SET Status = 'Approved', ApprovedAmount = Amount
OUTPUT inserted.ClaimId, deleted.Status, inserted.Status INTO @Changed
WHERE Status = 'Pending';
ROLLBACK;                           -- table variables are NOT rolled back

SELECT * FROM @Changed;
-- 1002  Pending  Approved
-- 1007  Pending  Approved
```

Notes: OUTPUT row order is not guaranteed. `OUTPUT` without `INTO` cannot be used on a table that has enabled triggers (use `OUTPUT ... INTO`). The target of `OUTPUT INTO` cannot have triggers or take part in FKs.

**Move rows in one statement** (delete from one table, insert into another):

```sql
INSERT INTO dbo.ClaimsArchive (ClaimId, PolicyId, Amount, Status)
SELECT ClaimId, PolicyId, Amount, Status
FROM (
    DELETE FROM dbo.Claims
    OUTPUT deleted.ClaimId, deleted.PolicyId, deleted.Amount, deleted.Status
    WHERE Status = 'Settled'
) AS moved;       -- "composable DML"; wrap in BEGIN TRAN/ROLLBACK if experimenting
```

## 7. MERGE (Upsert)

`MERGE` compares a **source** with a **target** and inserts, updates or deletes in a single statement. Typical use: synchronise a table from a staging/feed table.

```sql
MERGE target AS t
USING source AS s
    ON t.Key = s.Key
WHEN MATCHED [AND condition] THEN UPDATE SET ...        -- in both
WHEN NOT MATCHED [BY TARGET] THEN INSERT (...) VALUES (...)   -- only in source
WHEN NOT MATCHED BY SOURCE THEN DELETE;                 -- only in target
```

**Example: sync a hospital list from a feed.** Use a copy so FKs from `Claims` do not interfere.

```sql
SELECT HospitalId, Name, City INTO #Hosp FROM dbo.Hospitals
WHERE HospitalId <= 4;                -- the 4 seed hospitals

DECLARE @Feed TABLE (HospitalId INT, Name VARCHAR(50), City VARCHAR(50));
INSERT INTO @Feed VALUES
(1, 'City Care',     'Pune'),     -- unchanged
(2, 'Lifeline Plus', 'Mumbai'),   -- renamed
(5, 'Hope Clinic',   'Delhi');    -- new

MERGE #Hosp AS t
USING @Feed AS s
    ON t.HospitalId = s.HospitalId
WHEN MATCHED AND (t.Name <> s.Name OR t.City <> s.City) THEN
    UPDATE SET t.Name = s.Name, t.City = s.City
WHEN NOT MATCHED BY TARGET THEN
    INSERT (HospitalId, Name, City) VALUES (s.HospitalId, s.Name, s.City)
WHEN NOT MATCHED BY SOURCE THEN
    DELETE
OUTPUT $action AS Action,
       COALESCE(inserted.HospitalId, deleted.HospitalId) AS HospitalId,
       deleted.Name AS OldName, inserted.Name AS NewName;      -- MERGE must end with ;
-- Action  HospitalId  OldName      NewName          (order not guaranteed)
-- UPDATE  2           Lifeline     Lifeline Plus
-- INSERT  5           NULL         Hope Clinic
-- DELETE  3           Apollo Plus  NULL
-- DELETE  4           Sunrise      NULL
-- (hospital 1 matched but is unchanged, so the AND condition skipped it)

SELECT * FROM #Hosp ORDER BY HospitalId;
-- 1  City Care      Pune
-- 2  Lifeline Plus  Mumbai
-- 5  Hope Clinic    Delhi
```

**Rules**

- The statement **must end with a semicolon**.
- `WHEN MATCHED` can appear at most twice (one UPDATE and one DELETE, the first with an extra `AND` condition); `NOT MATCHED BY TARGET` once; `NOT MATCHED BY SOURCE` at most twice.
- If one target row matches **more than one** source row, MERGE fails: "The MERGE statement attempted to UPDATE or DELETE the same row more than once." Deduplicate the source.
- `$action` in OUTPUT returns `'INSERT'`, `'UPDATE'` or `'DELETE'`.
- Careful with `NOT MATCHED BY SOURCE ... DELETE` when the source is only a partial feed: it deletes everything not in the feed. Restrict it: `WHEN NOT MATCHED BY SOURCE AND t.City = 'Pune' THEN DELETE`.
- `<>` comparisons ignore NULLs (NULL <> 'x' is UNKNOWN). For nullable columns use `EXISTS (SELECT t.Col EXCEPT SELECT s.Col)` or `IS DISTINCT FROM` (2022+).

**Caveats (why many teams avoid MERGE)**

- Historically many bugs (wrong results with filtered indexes, indexed views, triggers and some FK/partitioning cases); most are fixed, but caution persists.
- Under concurrency, MERGE is **not** automatically safe as an upsert: two sessions can both see "not matched" and both insert, causing a PK violation. Add `WITH (HOLDLOCK)` (serializable) on the target: `MERGE dbo.T WITH (HOLDLOCK) AS t ...`.
- Triggers fire once per action type, which surprises some trigger code.

**Simple upsert alternative** (clear and safe with the right locking):

```sql
DECLARE @Id INT = 4, @Name VARCHAR(50) = 'Sunrise Multispeciality', @City VARCHAR(50) = 'Pune';

BEGIN TRAN;
UPDATE dbo.Hospitals WITH (UPDLOCK, SERIALIZABLE)
SET Name = @Name, City = @City
WHERE HospitalId = @Id;

IF @@ROWCOUNT = 0
    INSERT INTO dbo.Hospitals (HospitalId, Name, City) VALUES (@Id, @Name, @City);
ROLLBACK;     -- COMMIT in real code
```

## 8. Safe Practice: Transactions and @@ROWCOUNT

**The routine before any manual data fix on a shared database**

1. Write the `SELECT` first with the same `FROM`/`JOIN`/`WHERE`, and check which rows and how many.
2. Turn it into the UPDATE/DELETE.
3. Run it inside an explicit transaction, check the row count, then COMMIT or ROLLBACK.

```sql
-- Step 1: preview
SELECT ClaimId, Status, ApprovedAmount FROM dbo.Claims WHERE Status = 'Pending';   -- 2 rows

-- Step 2 and 3: change with a guard
BEGIN TRAN;

UPDATE dbo.Claims
SET Status = 'Rejected', ApprovedAmount = 0
WHERE Status = 'Pending';

IF @@ROWCOUNT <> 2
BEGIN
    ROLLBACK;
    THROW 50001, 'Unexpected row count, rolled back.', 1;
END;

-- inspect, then:
ROLLBACK;   -- or COMMIT;
```

**`@@ROWCOUNT`** returns the rows affected by the **last statement**. Almost any statement resets it (even `SET`, `IF`, `PRINT` may), so read it **immediately** or copy it into a variable.

```sql
DECLARE @rows INT;
UPDATE dbo.Employees SET Email = Email WHERE DeptId = 1;
SET @rows = @@ROWCOUNT;           -- 3
PRINT CONCAT(@rows, ' rows');     -- 3 rows
SELECT @@ROWCOUNT;                -- 0 (PRINT reset it)
```

For counts above 2 billion use `ROWCOUNT_BIG()`.

**More safety habits**

- In SSMS, a highlighted fragment runs alone: highlighting only `DELETE FROM dbo.Claims` (without the WHERE line) deletes everything.
- Do not leave a transaction open: it holds locks and blocks others. Check with `SELECT @@TRANCOUNT;`.
- Use `SET XACT_ABORT ON` in scripts so any error rolls back the whole transaction.
- `SET NOCOUNT ON` in procedures stops "(n rows affected)" messages (faster for clients; does not affect `@@ROWCOUNT`).
- Take a backup or copy of the rows (`SELECT ... INTO dbo.Claims_Backup_20251126`) before large fixes.

## 9. Batching Large Deletes and Updates

Deleting millions of rows in one statement makes a huge transaction: the log grows, locks escalate to a table lock (blocking everyone), and a cancel means a long rollback. Delete in **batches** instead.

```sql
-- Throwaway table with 100,000 rows to demonstrate
SELECT TOP (100000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS Id,
       CAST('2024-01-01' AS DATE) AS LogDate
INTO dbo.BigLog
FROM sys.all_objects a CROSS JOIN sys.all_objects b;

DECLARE @BatchSize INT = 5000, @Deleted INT = 1, @Total INT = 0;

WHILE @Deleted > 0
BEGIN
    DELETE TOP (@BatchSize)
    FROM dbo.BigLog
    WHERE LogDate < '2025-01-01';

    SET @Deleted = @@ROWCOUNT;
    SET @Total  += @Deleted;

    -- optional: WAITFOR DELAY '00:00:01';   -- give other sessions room
END;

PRINT CONCAT('Deleted ', @Total, ' rows');   -- Deleted 100000 rows
DROP TABLE dbo.BigLog;
```

**Tips**

- Keep each batch below about 5,000 rows to avoid **lock escalation** (SQL Server tries to escalate at roughly 5,000 locks on one object).
- Each batch auto-commits, so the log can be reused (SIMPLE recovery) or backed up (FULL recovery) between batches.
- Make sure the `WHERE` is supported by an index, or every batch rescans the table.
- `DELETE TOP (n)` / `UPDATE TOP (n)` pick **arbitrary** rows; to control order, use a CTE with `TOP ... ORDER BY` and delete from the CTE.
- The same loop works for large updates: `UPDATE TOP (5000) ... WHERE <not yet updated>` (the WHERE must exclude already-updated rows or it loops forever).
- If you are removing most of a table, it can be faster to copy the rows to keep into a new table and swap, or to use `TRUNCATE`/partition switching.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Always use a column list in INSERT. Multi-row `VALUES` is atomic and limited to 1,000 rows.
- `INSERT ... SELECT` targets an existing table; `SELECT INTO` creates a new one.
- `SET IDENTITY_INSERT T ON` requires a column list; one table per session; turn it OFF afterwards.
- UPDATE/DELETE without WHERE affect every row. Preview with SELECT, run in a transaction, check `@@ROWCOUNT`.
- In `UPDATE ... SET`, all expressions see the old row values.
- UPDATE with JOIN: if several source rows match one target row, one arbitrary value wins silently.
- `OUTPUT` exposes `inserted` and `deleted`; use it to capture identity values from multi-row inserts and to audit changes.
- MERGE must end with `;`, fails if a target row matches two source rows, and needs `HOLDLOCK` for concurrency-safe upserts.
- `@@ROWCOUNT` is reset by the next statement; save it immediately.
- Batch big deletes with `DELETE TOP (n)` in a loop to keep transactions and locks small.

**Cheat sheet**

```sql
INSERT INTO dbo.T (A, B) VALUES (1, 'x'), (2, 'y');
INSERT INTO dbo.T (A, B) SELECT A, B FROM dbo.Src WHERE ...;
INSERT INTO dbo.T DEFAULT VALUES;
SET IDENTITY_INSERT dbo.T ON;  INSERT INTO dbo.T (Id, A) VALUES (99, 1);  SET IDENTITY_INSERT dbo.T OFF;

UPDATE dbo.T SET A = A + 1 WHERE Id = 5;
UPDATE t SET t.A = s.A FROM dbo.T t JOIN dbo.Src s ON s.Id = t.Id WHERE ...;
DELETE t FROM dbo.T t JOIN dbo.Src s ON s.Id = t.Id WHERE ...;
TRUNCATE TABLE dbo.T;

INSERT INTO dbo.T (A) OUTPUT inserted.Id VALUES (1), (2);
UPDATE dbo.T SET A = 0 OUTPUT deleted.A, inserted.A WHERE ...;

MERGE dbo.T WITH (HOLDLOCK) AS t
USING dbo.Src AS s ON t.Id = s.Id
WHEN MATCHED THEN UPDATE SET t.A = s.A
WHEN NOT MATCHED BY TARGET THEN INSERT (Id, A) VALUES (s.Id, s.A)
WHEN NOT MATCHED BY SOURCE THEN DELETE
OUTPUT $action, inserted.Id, deleted.Id;

BEGIN TRAN; UPDATE ...; IF @@ROWCOUNT <> 1 ROLLBACK; ELSE COMMIT;
WHILE 1 = 1 BEGIN DELETE TOP (5000) FROM dbo.T WHERE ...; IF @@ROWCOUNT = 0 BREAK; END;
```

**Checklist**

- [ ] Insert single and multi-row data with a column list
- [ ] Copy rows with INSERT ... SELECT
- [ ] Insert an explicit identity value with IDENTITY_INSERT
- [ ] Write an UPDATE and a DELETE that use a JOIN
- [ ] Capture old and new values with OUTPUT and OUTPUT INTO
- [ ] Write a MERGE with all three WHEN clauses and explain its concurrency caveat
- [ ] Wrap a data fix in BEGIN TRAN and verify @@ROWCOUNT before COMMIT
- [ ] Write a batched delete loop with DELETE TOP

**Interview questions (short answers)**

1. **Why specify a column list in INSERT?** It protects against column order changes and new columns, and documents intent.
2. **INSERT INTO ... SELECT vs SELECT INTO?** The first inserts into an existing table; the second creates a new table from the result.
3. **How do you insert an explicit value into an identity column?** `SET IDENTITY_INSERT T ON`, insert with a column list, then set it OFF.
4. **How do you update one table using values from another?** `UPDATE t SET ... FROM Target t JOIN Source s ON ...` (or MERGE, or a correlated subquery).
5. **What happens if the join in an UPDATE matches multiple source rows?** The target row is updated once with an arbitrary one of the values; no error is raised.
6. **What are the inserted and deleted tables?** Virtual tables available in OUTPUT and triggers holding new and old row versions.
7. **How do you get all identity values from a multi-row insert?** Use `OUTPUT inserted.Id` (optionally `INTO` a table variable).
8. **What does MERGE do?** Inserts, updates and/or deletes target rows based on a join with a source, in one statement.
9. **What is WHEN NOT MATCHED BY SOURCE?** Rows that exist in the target but not in the source; typically deleted or flagged.
10. **Is MERGE safe for concurrent upserts?** Not by default; use `WITH (HOLDLOCK)` on the target or another locking strategy.
11. **What error do you get when a target row matches two source rows in MERGE?** "attempted to UPDATE or DELETE the same row more than once".
12. **What is @@ROWCOUNT and its pitfall?** Rows affected by the last statement; it is reset by almost any following statement, so capture it immediately.
13. **How do you delete millions of rows safely?** In a loop of `DELETE TOP (n)` batches (under ~5,000 rows) with an index on the filter, so each transaction is small.
14. **Does a rollback undo changes to a table variable?** No, table variables are not affected by rollback (useful for capturing OUTPUT for logging).
15. **Do all expressions in an UPDATE SET see old or new values?** Old values; that is why `SET A = B, B = A` swaps columns.
