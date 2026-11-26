# Creating Databases & Tables (DDL)

Data Definition Language (DDL) builds and changes the structure that holds your data. This page covers creating and dropping databases, schemas, tables, IDENTITY columns and SEQUENCE objects, computed columns, changing tables with ALTER, renaming, TRUNCATE vs DELETE vs DROP, SELECT INTO, and a short look at temporal tables.

## 1. CREATE, ALTER and DROP DATABASE

### CREATE DATABASE

The simplest form copies the `model` database and uses the instance's default file locations and sizes.

```sql
CREATE DATABASE TechNotesDb;
GO
USE TechNotesDb;
GO
```

A full form controls files, sizes and growth. Each database has at least one **data file** (`.mdf`, extra ones are `.ndf`) and one **transaction log file** (`.ldf`).

```sql
CREATE DATABASE TechNotesDemo
ON PRIMARY (
    NAME = TechNotesDemo_data,
    FILENAME = 'C:\SQLData\TechNotesDemo.mdf',
    SIZE = 256MB,
    FILEGROWTH = 128MB          -- grow in fixed MB, not percent
)
LOG ON (
    NAME = TechNotesDemo_log,
    FILENAME = 'C:\SQLData\TechNotesDemo_log.ldf',
    SIZE = 128MB,
    FILEGROWTH = 64MB
)
COLLATE Latin1_General_100_CI_AS;
GO
```

In Azure SQL Database you cannot set files; you pick a service tier instead: `CREATE DATABASE X (EDITION = 'GeneralPurpose', SERVICE_OBJECTIVE = 'GP_Gen5_2');`.

### ALTER DATABASE

```sql
ALTER DATABASE TechNotesDemo MODIFY NAME = TechNotesDemo2;              -- rename
ALTER DATABASE TechNotesDemo2 SET RECOVERY SIMPLE;                       -- recovery model
ALTER DATABASE TechNotesDemo2 SET READ_ONLY;                             -- make read-only
ALTER DATABASE TechNotesDemo2 SET READ_WRITE;
ALTER DATABASE TechNotesDemo2 SET COMPATIBILITY_LEVEL = 160;             -- 160 = SQL Server 2022 behaviour
ALTER DATABASE TechNotesDemo2
    MODIFY FILE (NAME = TechNotesDemo_data, SIZE = 512MB);               -- grow a file
```

### DROP DATABASE

```sql
USE master;                                     -- you cannot drop the database you are in
GO
DROP DATABASE IF EXISTS TechNotesDemo2;         -- IF EXISTS: SQL Server 2016+
```

If other sessions are connected, the drop fails with "database is currently in use". Kick them out first (destructive: open transactions are rolled back):

```sql
ALTER DATABASE TechNotesDemo2 SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
DROP DATABASE TechNotesDemo2;
```

`DROP DATABASE` deletes the data and log files from disk. Take a backup first if there is any doubt.

## 2. Schemas

A **schema** is a named container inside a database. It groups related objects (`hr.Employees`, `claims.Claims`) and is a **security boundary**: you can grant permissions on a whole schema at once.

```sql
CREATE SCHEMA hr;                          -- must be the only statement in its batch
GO
CREATE SCHEMA claims AUTHORIZATION dbo;    -- owner dbo
GO

CREATE TABLE hr.Trainings (
    TrainingId INT         NOT NULL PRIMARY KEY,
    Title      VARCHAR(80) NOT NULL
);

GRANT SELECT ON SCHEMA::hr TO ReportingUser;            -- every table/view in hr

ALTER SCHEMA claims TRANSFER dbo.Hospitals;             -- move an object to another schema
ALTER SCHEMA dbo    TRANSFER claims.Hospitals;          -- move it back

DROP TABLE hr.Trainings;
DROP SCHEMA hr;                                          -- fails if the schema still has objects
```

**`dbo`** (database owner) is the default schema for most users. If you write `Employees` without a schema, SQL Server looks in your default schema first, then `dbo`. Always write `dbo.Employees` in code.

**Schema vs database:** a database is a separate unit of backup, restore and storage; a schema is only a logical namespace within one database. Cross-schema queries are normal; cross-database queries need three-part names and are not supported in Azure SQL Database.

## 3. CREATE TABLE

```sql
CREATE TABLE dbo.Projects (
    ProjectId   INT            NOT NULL IDENTITY(1,1),
    Name        NVARCHAR(100)  NOT NULL,
    DeptId      INT            NOT NULL,
    Budget      DECIMAL(12,2)  NULL,
    StartDate   DATE           NOT NULL CONSTRAINT DF_Projects_StartDate DEFAULT (CAST(GETDATE() AS DATE)),
    IsActive    BIT            NOT NULL CONSTRAINT DF_Projects_IsActive  DEFAULT (1),
    CreatedAt   DATETIME2(3)   NOT NULL CONSTRAINT DF_Projects_CreatedAt DEFAULT (SYSUTCDATETIME()),

    CONSTRAINT PK_Projects        PRIMARY KEY (ProjectId),
    CONSTRAINT FK_Projects_Depts  FOREIGN KEY (DeptId) REFERENCES dbo.Departments (DeptId),
    CONSTRAINT CK_Projects_Budget CHECK (Budget >= 0)
);
```

**Anatomy:** column name, data type, nullability, optional `IDENTITY`, `DEFAULT`, and constraints (inline after a column or as table-level `CONSTRAINT` clauses). Constraints are covered in detail on the "Constraints & Keys" page.

**Good habits**

- Always state `NULL` or `NOT NULL` explicitly (the default depends on session settings).
- Name constraints (`PK_`, `FK_`, `DF_`, `CK_`, `UQ_`) so you can drop or alter them later without looking up system-generated names like `PK__Projects__761ABEF0A3C1D8E4`.
- Schema-qualify the table name.
- Every table should have a primary key.

**Limits:** max 1,024 columns per table (30,000 for wide tables with sparse columns); a row's fixed-length data must fit in 8,060 bytes (variable-length data can overflow off-row).

**Temporary tables and table variables** (live in `tempdb`)

```sql
CREATE TABLE #PuneEmps (EmpId INT, Name VARCHAR(50));      -- local temp: this session only
CREATE TABLE ##SharedTemp (Id INT);                          -- global temp: visible to all sessions
DECLARE @Ids TABLE (Id INT PRIMARY KEY);                     -- table variable: this batch only
```

Local `#temp` tables are dropped automatically when the session (or the procedure that created them) ends.

**Check a table's structure**

```sql
EXEC sp_help 'dbo.Projects';                     -- columns, identity, constraints, indexes
SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_NAME = 'Departments'
ORDER BY ORDINAL_POSITION;
-- DeptId  int      NO
-- Name    varchar  NO
-- City    varchar  NO
```

## 4. IDENTITY Columns

`IDENTITY(seed, increment)` makes SQL Server generate the value on insert. Default is `(1,1)`. One identity column per table; it must be a whole-number type (`INT`, `BIGINT`, `SMALLINT`, `TINYINT`, or `DECIMAL(p,0)`) and cannot be NULL.

```sql
CREATE TABLE dbo.AuditLog (
    LogId   INT IDENTITY(100, 10) NOT NULL PRIMARY KEY,   -- 100, 110, 120, ...
    Message VARCHAR(200) NOT NULL
);

INSERT INTO dbo.AuditLog (Message) VALUES ('first'), ('second');   -- do not list LogId
SELECT LogId, Message FROM dbo.AuditLog;
-- 100  first
-- 110  second
```

**Gaps are normal.** Identity values are not reused after a rollback or delete, and a server restart can skip values (identity cache, up to 1,000 for `INT`). Never rely on identity being gap-free. Since 2017 you can turn the cache off per database with `ALTER DATABASE SCOPED CONFIGURATION SET IDENTITY_CACHE = OFF`, at a performance cost.

```sql
BEGIN TRAN;
INSERT INTO dbo.AuditLog (Message) VALUES ('rolled back');   -- uses 120
ROLLBACK;
INSERT INTO dbo.AuditLog (Message) VALUES ('third');         -- gets 130, not 120
```

### Getting the value just inserted

| Function | Scope | Returns last identity generated... |
| --- | --- | --- |
| `SCOPE_IDENTITY()` | Current session **and** current scope | ...by your statement in this procedure/batch. **Use this.** |
| `@@IDENTITY` | Current session, **any scope** | ...in your session, including by a **trigger** that fired on your insert |
| `IDENT_CURRENT('dbo.T')` | **Any session**, specific table | ...for that table by anyone. Unsafe under concurrency |

```sql
INSERT INTO dbo.AuditLog (Message) VALUES ('fourth');   -- LogId 140
SELECT SCOPE_IDENTITY();             -- 140
SELECT @@IDENTITY;                   -- 140 (but would be the trigger table's id if a trigger inserted elsewhere)
SELECT IDENT_CURRENT('dbo.AuditLog');-- 140 (or higher if another session inserted meanwhile)
```

The classic bug: a table has an `AFTER INSERT` trigger that writes to an audit table with its own identity. After your insert, `@@IDENTITY` returns the **audit table's** id, while `SCOPE_IDENTITY()` returns yours.

For multi-row inserts, neither function gives all the new values: use the `OUTPUT` clause (see the DML page).

```sql
INSERT INTO dbo.AuditLog (Message)
OUTPUT inserted.LogId, inserted.Message
VALUES ('fifth'), ('sixth');
-- 150  fifth
-- 160  sixth
```

### Managing identity

```sql
DBCC CHECKIDENT ('dbo.AuditLog', NORESEED);        -- show current value
DBCC CHECKIDENT ('dbo.AuditLog', RESEED, 999);     -- next insert gets 1009 (current + increment)

SET IDENTITY_INSERT dbo.AuditLog ON;               -- allow explicit values (column list required)
INSERT INTO dbo.AuditLog (LogId, Message) VALUES (5, 'manual');
SET IDENTITY_INSERT dbo.AuditLog OFF;

SELECT IDENT_SEED('dbo.AuditLog'), IDENT_INCR('dbo.AuditLog');   -- 100, 10
```

You cannot `UPDATE` an identity column, and you cannot add `IDENTITY` to an existing column with `ALTER`; you must add a new column or rebuild the table.

## 5. SEQUENCE Objects

A **SEQUENCE** (SQL Server 2012+) is a standalone object that hands out numbers. Unlike IDENTITY, it is not tied to one table.

```sql
CREATE SEQUENCE dbo.ClaimNumberSeq
    AS INT
    START WITH 5000
    INCREMENT BY 1
    MINVALUE 5000
    NO MAXVALUE
    NO CYCLE
    CACHE 50;

SELECT NEXT VALUE FOR dbo.ClaimNumberSeq;    -- 5000
SELECT NEXT VALUE FOR dbo.ClaimNumberSeq;    -- 5001

-- As a column default
CREATE TABLE dbo.ClaimNotes (
    NoteNo INT NOT NULL CONSTRAINT DF_ClaimNotes_NoteNo DEFAULT (NEXT VALUE FOR dbo.ClaimNumberSeq),
    Note   VARCHAR(200) NOT NULL
);
INSERT INTO dbo.ClaimNotes (Note) VALUES ('Docs received');   -- NoteNo 5002

ALTER SEQUENCE dbo.ClaimNumberSeq RESTART WITH 9000;
SELECT current_value FROM sys.sequences WHERE name = 'ClaimNumberSeq';   -- 9000 (next NEXT VALUE returns 9000)
```

| | IDENTITY | SEQUENCE |
| --- | --- | --- |
| Tied to | One column of one table | Independent object |
| Share across tables | No | Yes |
| Get value before insert | No | Yes (`NEXT VALUE FOR`) |
| Cycle / max value | No | Yes (`CYCLE`, `MAXVALUE`) |
| Reset | `DBCC CHECKIDENT` | `ALTER SEQUENCE ... RESTART` |
| Reserve a range | No | `sp_sequence_get_range` |
| Gaps | Yes | Yes |
| Explicit values | Need `IDENTITY_INSERT ON` | Just insert a value |

## 6. Computed Columns

A computed column is defined by an expression over other columns in the same row.

```sql
CREATE TABLE dbo.ClaimLines (
    LineId    INT IDENTITY PRIMARY KEY,
    Qty       INT           NOT NULL,
    UnitPrice DECIMAL(10,2) NOT NULL,
    LineTotal AS (Qty * UnitPrice),                     -- virtual: calculated on read
    LineTax   AS (Qty * UnitPrice * 0.18) PERSISTED     -- stored on disk, updated on write
);

INSERT INTO dbo.ClaimLines (Qty, UnitPrice) VALUES (3, 1500.00);
SELECT Qty, UnitPrice, LineTotal, LineTax FROM dbo.ClaimLines;
-- 3  1500.00  4500.00  810.0000

-- Add one to an existing table
ALTER TABLE dbo.Employees ADD AnnualSalary AS (Salary * 12);
SELECT Name, AnnualSalary FROM dbo.Employees WHERE EmpId = 2;   -- Rohit  1080000.00
ALTER TABLE dbo.Employees DROP COLUMN AnnualSalary;
```

| | Non-persisted (default) | PERSISTED |
| --- | --- | --- |
| Storage | None | Stored in the row |
| Cost | CPU on every read | Space + cost on insert/update |
| Index | Yes, if deterministic and precise | Yes, if deterministic (imprecise FLOAT is fine when persisted) |
| Requirement | | Expression must be **deterministic** (`GETDATE()` not allowed) |

You cannot insert or update a computed column directly. Indexing a computed column is a neat way to make a filter on an expression (`WHERE Qty * UnitPrice > 10000`) use an index.

## 7. ALTER TABLE: Add, Change and Drop Columns

```sql
-- Add a column (nullable: instant)
ALTER TABLE dbo.Departments ADD Budget DECIMAL(14,2) NULL;

-- Add a NOT NULL column to a table with rows: needs a DEFAULT
ALTER TABLE dbo.Departments
    ADD IsActive BIT NOT NULL CONSTRAINT DF_Departments_IsActive DEFAULT (1);
SELECT DeptId, Name, IsActive FROM dbo.Departments;   -- all 5 rows have IsActive = 1

-- Add a nullable column AND fill existing rows with the default
ALTER TABLE dbo.Departments
    ADD Region VARCHAR(20) NULL CONSTRAINT DF_Departments_Region DEFAULT ('West') WITH VALUES;

-- Change type / size / nullability (restate NULL/NOT NULL or it may change!)
ALTER TABLE dbo.Departments ALTER COLUMN City VARCHAR(80) NOT NULL;

-- Drop: constraints that depend on the column must go first
ALTER TABLE dbo.Departments DROP CONSTRAINT DF_Departments_IsActive, DF_Departments_Region;
ALTER TABLE dbo.Departments DROP COLUMN IsActive, Region, Budget;
ALTER TABLE dbo.Departments DROP COLUMN IF EXISTS Budget;      -- 2016+
```

**ALTER COLUMN gotchas**

- `ALTER COLUMN` without `NOT NULL` makes the column **nullable** (`City VARCHAR(80)` would silently become NULL-able). Always restate nullability.
- Shrinking a type (e.g. `VARCHAR(80)` → `VARCHAR(10)`) fails if any value would be truncated.
- You cannot alter a column that is part of an index, PK, FK or computed column definition without dropping those first.
- Widening `VARCHAR(50)` → `VARCHAR(80)` is a quick metadata change; changing `INT` → `BIGINT` rewrites every row (slow and log-heavy on large tables).
- Adding a `NOT NULL` column with a constant default is a metadata-only operation in Enterprise edition (2012+), so it is instant even on huge tables.

## 8. Renaming with sp_rename

There is no `RENAME` statement in SQL Server; use the system procedure `sp_rename`.

```sql
EXEC sp_rename 'dbo.Projects', 'DeptProjects';                          -- table (new name WITHOUT schema)
EXEC sp_rename 'dbo.DeptProjects.Budget', 'BudgetAmount', 'COLUMN';     -- column
EXEC sp_rename 'dbo.DeptProjects.IX_Old', 'IX_New', 'INDEX';            -- index
EXEC sp_rename 'dbo.CK_Projects_Budget', 'CK_DeptProjects_Budget';      -- constraint (OBJECT)
-- Caution: Changing any part of an object name could break scripts and stored procedures.
```

Renaming does **not** update views, procedures or functions that reference the old name; they break at run time. Search for references with `sys.sql_expression_dependencies` or `sp_depends` first. Writing `'dbo.NewName'` as the new name creates a table literally called `dbo.NewName` in `dbo`, a common mistake.

## 9. DROP TABLE and DROP ... IF EXISTS

```sql
DROP TABLE dbo.ClaimLines;                 -- error if it does not exist
DROP TABLE IF EXISTS dbo.ClaimLines;       -- 2016+: no error
DROP TABLE IF EXISTS #PuneEmps;            -- works for temp tables too

-- Before 2016
IF OBJECT_ID('dbo.ClaimLines', 'U') IS NOT NULL
    DROP TABLE dbo.ClaimLines;
```

`DROP TABLE` removes the definition, data, indexes, triggers, constraints and permissions. A table **referenced by a foreign key** cannot be dropped until the FK (or the child table) is dropped:

```sql
DROP TABLE dbo.Departments;
-- ERROR: Could not drop object 'dbo.Departments' because it is referenced by a FOREIGN KEY constraint.
```

`IF EXISTS` also works for `DATABASE`, `VIEW`, `PROCEDURE`, `FUNCTION`, `TRIGGER`, `INDEX`, `SCHEMA`, `SEQUENCE`, `CONSTRAINT` and `COLUMN`. For views, procedures and functions, `CREATE OR ALTER` (2016 SP1+) is usually better than drop-and-create because it keeps permissions.

## 10. TRUNCATE vs DELETE vs DROP

```sql
SELECT * INTO dbo.ClaimsCopy FROM dbo.Claims;       -- 7 rows to experiment with

DELETE FROM dbo.ClaimsCopy WHERE Status = 'Pending';   -- (2 rows affected): 1002, 1007
DELETE FROM dbo.ClaimsCopy;                            -- (5 rows affected), table remains
TRUNCATE TABLE dbo.ClaimsCopy;                         -- removes all rows, no WHERE allowed
DROP TABLE dbo.ClaimsCopy;                             -- table gone
```

| | DELETE | TRUNCATE | DROP |
| --- | --- | --- | --- |
| Category | DML | DDL | DDL |
| Removes | Selected rows (`WHERE`) or all | All rows | Rows **and** table definition |
| `WHERE` clause | Yes | No (2016+ can truncate specific partitions) | No |
| Logging | Every row logged | Only page deallocations logged | Minimal |
| Speed on big tables | Slow | Very fast | Very fast |
| Fires DELETE triggers | Yes | No | No |
| Resets IDENTITY | No | **Yes**, back to the seed | n/a |
| Table referenced by FK | Allowed (if no child rows violate) | **Not allowed** (even if child is empty) | Not allowed |
| Locks | Row/page locks (may escalate) | Table + schema lock | Schema lock |
| Rollback inside a transaction | Yes | **Yes** | Yes |
| Permission | DELETE | ALTER on the table | ALTER / CONTROL |
| Indexed views / replication | Works | Not allowed | |

The myth "TRUNCATE cannot be rolled back" is false in SQL Server:

```sql
SELECT * INTO dbo.ClaimsCopy FROM dbo.Claims;
BEGIN TRAN;
    TRUNCATE TABLE dbo.ClaimsCopy;
    SELECT COUNT(*) FROM dbo.ClaimsCopy;   -- 0
ROLLBACK;
SELECT COUNT(*) FROM dbo.ClaimsCopy;       -- 7
DROP TABLE dbo.ClaimsCopy;
```

## 11. SELECT INTO

`SELECT ... INTO NewTable` creates a **new** table from a query's result and fills it in one step. It is minimally logged under the SIMPLE or BULK_LOGGED recovery model, so it is fast.

```sql
SELECT EmpId, Name, Salary
INTO dbo.PuneEmployees
FROM dbo.Employees e
WHERE e.DeptId IN (SELECT DeptId FROM dbo.Departments WHERE City = 'Pune');
-- (5 rows affected): Anita, Rohit, Amit (IT) and Neha, Pooja (Finance)

-- Copy the structure only (no rows)
SELECT * INTO dbo.ClaimsEmpty FROM dbo.Claims WHERE 1 = 0;

-- Into a temp table
SELECT ClaimId, Amount INTO #BigClaims FROM dbo.Claims WHERE Amount >= 100000;
-- (2 rows affected): 1002 (120000), 1005 (250000)
```

**What it copies:** column names, data types, nullability and the IDENTITY property (in most cases).
**What it does not copy:** primary key, indexes, constraints (CHECK, FK, DEFAULT, UNIQUE), triggers and permissions. Add them afterwards.

- The target **must not exist**; to add rows to an existing table use `INSERT INTO ... SELECT`.
- SQL Server 2017+ supports `SELECT ... INTO NewTable ON FileGroupName`.

## 12. Temporal Tables (Briefly)

**System-versioned temporal tables** (SQL Server 2016+) keep the full history of every row automatically. SQL Server maintains two period columns and a history table.

```sql
CREATE TABLE dbo.PolicyRates (
    PolicyId  INT          NOT NULL PRIMARY KEY,
    Premium   DECIMAL(10,2) NOT NULL,
    ValidFrom DATETIME2(0) GENERATED ALWAYS AS ROW START NOT NULL,
    ValidTo   DATETIME2(0) GENERATED ALWAYS AS ROW END   NOT NULL,
    PERIOD FOR SYSTEM_TIME (ValidFrom, ValidTo)
)
WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.PolicyRatesHistory));

INSERT INTO dbo.PolicyRates (PolicyId, Premium) VALUES (1, 12000);
UPDATE dbo.PolicyRates SET Premium = 13500 WHERE PolicyId = 1;   -- old row moves to history

SELECT * FROM dbo.PolicyRates FOR SYSTEM_TIME ALL WHERE PolicyId = 1;   -- both versions
SELECT * FROM dbo.PolicyRates FOR SYSTEM_TIME AS OF '2025-01-01T00:00:00';   -- as it was then

-- To drop: switch versioning off first
ALTER TABLE dbo.PolicyRates SET (SYSTEM_VERSIONING = OFF);
DROP TABLE dbo.PolicyRates, dbo.PolicyRatesHistory;
```

Uses: auditing, "what was the value on date X", recovering from accidental updates, slowly changing dimensions. Period columns are in UTC. You cannot `TRUNCATE` a table while versioning is on.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `CREATE DATABASE` copies `model`; set file growth in MB, not percent. Use `DROP DATABASE IF EXISTS` (2016+) from `master`.
- Schemas are namespaces and security boundaries; `CREATE SCHEMA` must be alone in its batch. Always write `dbo.Table`.
- Name every constraint; always state `NULL`/`NOT NULL`.
- IDENTITY has gaps (rollbacks, restarts) and cannot be updated. Use `SCOPE_IDENTITY()`, not `@@IDENTITY` (triggers) or `IDENT_CURRENT` (other sessions).
- SEQUENCE is table-independent and can give a value before the insert.
- Computed columns: `PERSISTED` stores the value; expression must be deterministic to persist or index.
- `ALTER COLUMN` must restate `NOT NULL`, otherwise the column becomes nullable.
- `sp_rename` does not fix references in views or procedures.
- TRUNCATE: all rows, fast, resets identity, no triggers, blocked by FKs, **can** be rolled back.
- `SELECT INTO` creates a new table but does not copy keys, indexes or constraints.
- Temporal tables keep history automatically; query with `FOR SYSTEM_TIME`.

**Cheat sheet**

```sql
CREATE DATABASE Db;  ALTER DATABASE Db MODIFY NAME = Db2;  DROP DATABASE IF EXISTS Db2;
CREATE SCHEMA hr;    ALTER SCHEMA hr TRANSFER dbo.T;       DROP SCHEMA hr;

CREATE TABLE dbo.T (
    Id    INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_T PRIMARY KEY,
    Name  VARCHAR(50) NOT NULL,
    Total AS (Qty * Price) PERSISTED,
    ...
);
SELECT SCOPE_IDENTITY();                                -- id from my last insert
DBCC CHECKIDENT ('dbo.T', RESEED, 0);
SET IDENTITY_INSERT dbo.T ON;  /* insert with column list */  SET IDENTITY_INSERT dbo.T OFF;

CREATE SEQUENCE dbo.Seq START WITH 1 INCREMENT BY 1;  SELECT NEXT VALUE FOR dbo.Seq;

ALTER TABLE dbo.T ADD Col INT NULL;
ALTER TABLE dbo.T ALTER COLUMN Col BIGINT NOT NULL;
ALTER TABLE dbo.T DROP COLUMN IF EXISTS Col;
EXEC sp_rename 'dbo.T.Old', 'New', 'COLUMN';

DROP TABLE IF EXISTS dbo.T;
TRUNCATE TABLE dbo.T;
SELECT * INTO dbo.T_Copy FROM dbo.T WHERE 1 = 0;        -- structure only
```

**Checklist**

- [ ] Create, rename and drop a database (handling active connections)
- [ ] Create a schema, a table in it, and transfer a table between schemas
- [ ] Create a table with named PK, FK, CHECK and DEFAULT constraints
- [ ] Explain identity gaps and the difference between SCOPE_IDENTITY, @@IDENTITY and IDENT_CURRENT
- [ ] Use SET IDENTITY_INSERT and DBCC CHECKIDENT
- [ ] Create a SEQUENCE and use it as a default
- [ ] Add a persisted computed column
- [ ] Add a NOT NULL column to a table that already has rows
- [ ] Compare TRUNCATE, DELETE and DROP from memory
- [ ] Copy a table with SELECT INTO and list what is not copied

**Interview questions (short answers)**

1. **What is DDL?** Statements that define structure: CREATE, ALTER, DROP, TRUNCATE.
2. **Schema vs database?** A database is a separate storage/backup unit; a schema is a namespace and security container inside a database.
3. **SCOPE_IDENTITY vs @@IDENTITY vs IDENT_CURRENT?** SCOPE_IDENTITY: last identity in my session and scope. @@IDENTITY: my session, any scope (includes triggers). IDENT_CURRENT: last for a table across all sessions.
4. **Why are there gaps in an IDENTITY column?** Rolled-back inserts, deleted rows, and identity cache loss on restart; values are never reused.
5. **How do you insert an explicit value into an identity column?** `SET IDENTITY_INSERT dbo.T ON`, insert with an explicit column list, then set it OFF.
6. **IDENTITY vs SEQUENCE?** IDENTITY belongs to one column; SEQUENCE is a standalone object that can be shared, fetched before insert, cycled and restarted.
7. **What is a persisted computed column?** A computed column whose value is stored on disk and updated when its inputs change; it must be deterministic.
8. **How do you add a NOT NULL column to a table with data?** Add it with a DEFAULT constraint; existing rows get the default.
9. **What happens if you ALTER COLUMN without NOT NULL?** The column becomes nullable.
10. **TRUNCATE vs DELETE?** TRUNCATE removes all rows by deallocating pages, resets identity, fires no triggers and is blocked by FKs; DELETE removes rows one by one, supports WHERE and fires triggers.
11. **Can TRUNCATE be rolled back?** Yes, inside an explicit transaction.
12. **Why can't you TRUNCATE a table that is referenced by a foreign key?** TRUNCATE does not check rows individually, so it is blocked whenever any FK references the table; use DELETE or drop the FK.
13. **What does SELECT INTO not copy?** Primary keys, indexes, constraints, triggers and permissions.
14. **How do you rename a column?** `EXEC sp_rename 'dbo.Table.OldCol', 'NewCol', 'COLUMN';`
15. **What is a temporal table?** A system-versioned table where SQL Server keeps every previous row version in a history table, queryable with FOR SYSTEM_TIME.
