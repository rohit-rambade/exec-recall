# Introduction to SQL Server

What a relational database is, how Microsoft SQL Server and T-SQL fit in, the editions and tools you will use, how a server is organised (databases, schemas, tables, system databases), how a query is logically processed, and the five families of SQL commands.

## 1. Databases and RDBMS

A **database** is an organised, persistent collection of data. A **Database Management System (DBMS)** is the software that stores that data, lets many users read and change it at the same time, and protects it (security, backups, crash recovery).

A **Relational DBMS (RDBMS)** stores data in **tables** (relations) made of **rows** and **columns**, and links tables through **keys**. Microsoft SQL Server, PostgreSQL, MySQL and Oracle are all RDBMSs.

**Core ideas of the relational model**

| Idea | Meaning | Example in TechNotesDb |
| --- | --- | --- |
| Table (relation) | A set of rows describing one kind of thing | `Employees` |
| Row (record, tuple) | One instance | Rohit's row |
| Column (field, attribute) | One property, with a fixed data type | `Salary DECIMAL(10,2)` |
| Primary key | Column(s) that uniquely identify a row | `EmpId` |
| Foreign key | Column that points to a key in another table | `Employees.DeptId` → `Departments.DeptId` |
| Constraint | A rule the database enforces | `CHECK (Salary > 0)` |

**Why use an RDBMS instead of files?**

- **Integrity:** keys and constraints stop bad data (an employee in a department that does not exist).
- **Concurrency:** many users can read and write safely at once (locking, isolation levels).
- **ACID transactions:** Atomic, Consistent, Isolated, Durable. A transfer either fully happens or not at all, even if the server crashes.
- **Declarative querying:** you say *what* you want with SQL; the **query optimizer** decides *how* to get it (which index, which join algorithm).
- **Security, backup and recovery** built in.

**Normalisation in one line:** store each fact once (department city lives in `Departments`, not repeated on every employee row) and link with keys. See the sample database diagram on the "Sample Database" page.

## 2. SQL vs T-SQL

**SQL** (Structured Query Language) is the ANSI/ISO standard language for relational databases. Every vendor implements the standard plus its own extensions.

**T-SQL** (Transact-SQL) is Microsoft's dialect, used by SQL Server, Azure SQL Database and Azure SQL Managed Instance. It adds procedural features and many functions.

| Feature | Standard SQL | T-SQL extension |
| --- | --- | --- |
| Limit rows | `FETCH FIRST n ROWS ONLY` | `TOP (n)` (and `OFFSET ... FETCH`) |
| Variables | Not in core | `DECLARE @x INT = 5;` |
| Control flow | Not in core | `IF ... ELSE`, `WHILE`, `BEGIN ... END` |
| Error handling | Not in core | `TRY ... CATCH`, `THROW` |
| String concat | `\|\|` | `+` or `CONCAT()` |
| Identity column | `GENERATED ... AS IDENTITY` | `IDENTITY(1,1)` |
| Batch separator | none | `GO` (a client command, not T-SQL) |

```sql
-- Standard-ish SQL
SELECT Name, Salary FROM Employees WHERE Salary > 80000;

-- T-SQL extras: variable, TOP, IF
DECLARE @MinSalary DECIMAL(10,2) = 80000;

SELECT TOP (2) Name, Salary
FROM Employees
WHERE Salary > @MinSalary
ORDER BY Salary DESC;
-- Anita  150000.00
-- Rohit   90000.00

IF EXISTS (SELECT 1 FROM Departments WHERE Name = 'Legal')
    PRINT 'Legal exists';            -- Legal exists
```

SQL keywords are **case-insensitive** (`select` = `SELECT`). Whether data comparisons are case-sensitive depends on the **collation** (the default `SQL_Latin1_General_CP1_CI_AS` is Case-Insensitive, Accent-Sensitive), so `WHERE Name = 'rohit'` finds Rohit by default.

## 3. SQL Server Editions and Deployment Options

| Edition | Cost | Limits / purpose |
| --- | --- | --- |
| **Express** | Free | Production use allowed; 10 GB per database, limited memory and CPU (lesser of 1 socket / 4 cores); no SQL Agent |
| **Developer** | Free | Full Enterprise features, **not licensed for production**; ideal for learning and dev machines |
| **Standard** | Paid | Mid-size production; caps on memory and cores; fewer HA/performance features |
| **Enterprise** | Paid | All features: online index rebuilds, full Always On availability groups, partitioning at scale, unlimited virtualisation |
| **Evaluation** | Free 180 days | Enterprise features for trial |

**Cloud and other platforms**

| Option | What you manage | Notes |
| --- | --- | --- |
| SQL Server on a VM (IaaS) | OS + SQL Server | Same as on-premises, just hosted |
| **Azure SQL Managed Instance** | Databases only | Near 100% compatible with SQL Server: SQL Agent, cross-database queries, CLR |
| **Azure SQL Database** | One database (PaaS) | Fully managed, always on latest engine; no `USE` to switch databases, no SQL Agent, no cross-database queries by default |
| SQL Server on Linux / Docker | Container or Linux host | Same engine since SQL Server 2017 |

**Versions you will meet:** 2016, 2017 (Linux support, `STRING_AGG`, `TRIM`), 2019 (intelligent query processing, UTF-8 collations), 2022 (`GREATEST`/`LEAST`, `GENERATE_SERIES`, `DATE_BUCKET`, ledger tables), 2025 (native `json` and `vector` types, regex functions). Check yours with:

```sql
SELECT @@VERSION;                          -- full version string
SELECT SERVERPROPERTY('ProductVersion');   -- e.g. 16.0.x = SQL Server 2022
SELECT SERVERPROPERTY('Edition');          -- e.g. Developer Edition (64-bit)
```

Major version numbers: 13 = 2016, 14 = 2017, 15 = 2019, 16 = 2022, 17 = 2025.

## 4. Installing and Client Tools

**Installing (local dev machine)**

1. Download **SQL Server Developer** (or Express) from Microsoft and run the installer; choose "Basic" for a default instance.
2. Pick an authentication mode: **Windows Authentication** (uses your Windows login) or **Mixed Mode** (also allows SQL logins like `sa` with a password).
3. Default instance is reached as `localhost` or `.`; a named instance as `localhost\SQLEXPRESS`.
4. Alternatively, run it in Docker: `mcr.microsoft.com/mssql/server:2022-latest`, then connect to `localhost,1433`.

**Tools**

| Tool | Use |
| --- | --- |
| **SSMS** (SQL Server Management Studio) | Windows-only, full admin + query tool: Object Explorer, execution plans, Agent jobs, backups |
| **Azure Data Studio** | Lightweight cross-platform editor with notebooks (Microsoft has announced its retirement; the **MSSQL extension for VS Code** is its successor) |
| **VS Code + MSSQL extension** | Query editing, schema browsing, inside your code editor |
| **sqlcmd** | Command-line client for scripts and automation |

**SSMS basics worth knowing**

- `Ctrl+N` new query window; **F5** (or `Ctrl+E`) executes the whole window, or only the **selected** text if you highlight some.
- The database drop-down (or `USE TechNotesDb;`) sets the current database.
- `Ctrl+L` shows the estimated execution plan; `Ctrl+M` toggles "include actual execution plan".
- `Ctrl+R` hides/shows the results pane; `Ctrl+T` results as text, `Ctrl+D` results as grid.
- The **Messages** tab shows row counts (`(9 rows affected)`), `PRINT` output and errors.

## 5. How a Server Is Organised

```mermaid
flowchart TD
    I[SQL Server instance] --> M[master / model / msdb / tempdb]
    I --> D[TechNotesDb]
    D --> S1[Schema: dbo]
    D --> S2[Schema: hr]
    S1 --> T1[Table: Employees]
    S1 --> T2[Table: Claims]
    S1 --> V[Views, procedures, functions]
    T1 --> C[Columns + rows]
```

- **Instance:** one installed SQL Server service. A machine can host several instances.
- **Database:** a container for objects, stored as at least one **data file** (`.mdf`) and one **log file** (`.ldf`).
- **Schema:** a namespace inside a database that groups objects and is a unit of security. The default is `dbo` (database owner).
- **Objects:** tables, views, stored procedures, functions, triggers, indexes, sequences.

**Object names** can have up to four parts: `server.database.schema.object`.

```sql
SELECT Name FROM Employees;                         -- resolved via your default schema (dbo)
SELECT Name FROM dbo.Employees;                     -- recommended: always schema-qualify
SELECT Name FROM TechNotesDb.dbo.Employees;         -- three-part name (works from any database)
```

Always schema-qualify (`dbo.Employees`) in production code: it avoids name-resolution surprises and helps plan reuse.

**Identifiers:** names with spaces or reserved words must be delimited with square brackets (or double quotes when `QUOTED_IDENTIFIER` is ON): `[Order Details]`, `[User]`.

## 6. System Databases

Every instance has four system databases (plus the hidden `mssqlsystemresource`).

| Database | Purpose | Notes |
| --- | --- | --- |
| **master** | Instance-wide metadata: logins, linked servers, list of databases, configuration | Back it up; without it the instance will not start |
| **model** | Template copied when you `CREATE DATABASE` | Add an object to `model` and every new database gets it; also used to create `tempdb` |
| **msdb** | SQL Server Agent jobs, schedules, alerts, backup/restore history, Database Mail | Not available in Azure SQL Database |
| **tempdb** | Temp tables (`#t`), table variables, sort/hash spills, row versions for snapshot isolation | **Recreated empty at every restart**; shared by all users, often a performance hotspot |

```sql
SELECT name, database_id, create_date
FROM sys.databases
ORDER BY database_id;
-- master      1
-- tempdb      2
-- model       3
-- msdb        4
-- TechNotesDb 5 (or higher)

SELECT DB_NAME();      -- current database name
```

## 7. Batches, GO and Comments

A **batch** is a group of statements sent to the server together; it is parsed and compiled as one unit.

`GO` is **not T-SQL**. It is a command understood by SSMS, sqlcmd and Azure Data Studio that means "send everything above as a batch". The server never sees it.

**Why `GO` matters**

- Some statements must be the **first in a batch**: `CREATE VIEW`, `CREATE PROCEDURE`, `CREATE FUNCTION`, `CREATE TRIGGER`, `CREATE SCHEMA`.
- **Variables do not survive** across `GO`; they are scoped to a batch.
- A compile error in one batch does not stop later batches.
- `GO n` repeats the batch n times (handy for test data).

```sql
DECLARE @City VARCHAR(50) = 'Pune';
SELECT Name FROM dbo.Departments WHERE City = @City;   -- IT, Finance
GO

SELECT @City;      -- ERROR: Must declare the scalar variable "@City" (new batch)
GO

CREATE VIEW dbo.vPuneDepartments AS                    -- must start its own batch
SELECT DeptId, Name FROM dbo.Departments WHERE City = 'Pune';
GO
```

**Statement terminator:** the semicolon `;` is optional for most statements but **required** before a CTE (`;WITH`), after `MERGE`, and before `THROW`. Microsoft has deprecated omitting it, so end every statement with `;`.

**Comments**

```sql
-- Single-line comment: everything after the two dashes

/* Multi-line comment:
   useful for headers and for temporarily
   disabling a block of code */

SELECT Name /* inline comment */ FROM dbo.Employees;
```

SSMS shortcuts: `Ctrl+K, Ctrl+C` to comment out a selection, `Ctrl+K, Ctrl+U` to uncomment.

## 8. Logical Query Processing Order

You **write** a query in one order but SQL Server **logically evaluates** it in another. This explains most "invalid column name" errors.

| Written order | Logical processing order |
| --- | --- |
| 1. SELECT | 1. **FROM** (and JOINs, APPLY) |
| 2. FROM | 2. **WHERE** |
| 3. WHERE | 3. **GROUP BY** |
| 4. GROUP BY | 4. **HAVING** |
| 5. HAVING | 5. **SELECT** (expressions, aliases, then DISTINCT) |
| 6. ORDER BY | 6. **ORDER BY** |
|  | 7. **TOP / OFFSET-FETCH** |

```mermaid
flowchart LR
    A[FROM / JOIN] --> B[WHERE] --> C[GROUP BY] --> D[HAVING] --> E[SELECT] --> F[DISTINCT] --> G[ORDER BY] --> H[TOP / OFFSET]
```

**Worked example: total salary per department, only departments over 100,000**

```sql
SELECT   DeptId, SUM(Salary) AS TotalSalary      -- 5. compute columns and alias
FROM     dbo.Employees                            -- 1. all 9 rows
WHERE    DeptId IS NOT NULL                       -- 2. drops Sahil -> 8 rows
GROUP BY DeptId                                   -- 3. groups: 1, 2, 3, 4
HAVING   SUM(Salary) > 100000                     -- 4. keeps groups 1, 3, 4
ORDER BY TotalSalary DESC;                        -- 6. alias is visible here
-- DeptId  TotalSalary
-- 1       315000.00     (Anita 150000 + Rohit 90000 + Amit 75000)
-- 3       164000.00     (Neha 82000 + Pooja 82000)
-- 4       103000.00     (Kabir 55000 + Meera 48000)
-- (HR = 60000 is removed by HAVING)
```

**Consequences**

- A column alias defined in `SELECT` **cannot** be used in `WHERE`, `GROUP BY` or `HAVING` (they run earlier), but **can** be used in `ORDER BY`.
- `WHERE` filters **rows** before grouping; `HAVING` filters **groups** after grouping. Aggregates are not allowed in `WHERE`.
- With `GROUP BY`, every non-aggregated column in `SELECT` must appear in `GROUP BY`.

```sql
SELECT Name, Salary * 12 AS AnnualSalary
FROM dbo.Employees
WHERE AnnualSalary > 1000000;     -- ERROR: Invalid column name 'AnnualSalary'

-- Fix: repeat the expression (or use a CTE / CROSS APPLY)
SELECT Name, Salary * 12 AS AnnualSalary
FROM dbo.Employees
WHERE Salary * 12 > 1000000;
-- Anita  1800000.00
-- Rohit  1080000.00
```

This is the **logical** order. The optimizer may physically execute steps in any order (for example, push a filter into an index seek) as long as the result is the same.

## 9. SQL Command Categories

| Category | Stands for | Purpose | Main commands |
| --- | --- | --- | --- |
| **DDL** | Data Definition Language | Define/change structure | `CREATE`, `ALTER`, `DROP`, `TRUNCATE` |
| **DML** | Data Manipulation Language | Change data | `INSERT`, `UPDATE`, `DELETE`, `MERGE` |
| **DQL** | Data Query Language | Read data | `SELECT` |
| **DCL** | Data Control Language | Permissions | `GRANT`, `REVOKE`, `DENY` |
| **TCL** | Transaction Control Language | Manage transactions | `BEGIN TRAN`, `COMMIT`, `ROLLBACK`, `SAVE TRAN` |

Some books fold `SELECT` into DML; `TRUNCATE` is classed as DDL because it deallocates pages and needs `ALTER` permission.

**DDL: create a structure**

```sql
CREATE TABLE dbo.Projects (
    ProjectId INT         NOT NULL PRIMARY KEY,
    Name      VARCHAR(50) NOT NULL,
    DeptId    INT         NOT NULL REFERENCES dbo.Departments(DeptId)
);
```

**DML: change data**

```sql
INSERT INTO dbo.Projects (ProjectId, Name, DeptId)
VALUES (1, 'Claims Portal', 1);      -- (1 row affected)
```

**DQL: read data**

```sql
SELECT Name, City FROM dbo.Departments WHERE City = 'Mumbai';
-- HR      Mumbai
-- Claims  Mumbai
```

**DCL: permissions** (`DENY` is T-SQL specific and beats any `GRANT`)

```sql
GRANT SELECT ON dbo.Employees TO ReportingUser;
REVOKE SELECT ON dbo.Employees FROM ReportingUser;
DENY DELETE ON dbo.Claims TO ReportingUser;
```

**TCL: transactions**

```sql
BEGIN TRANSACTION;
    UPDATE dbo.Employees SET Salary = Salary * 1.10 WHERE DeptId = 3;   -- (2 rows affected)
    -- check the result, then decide
ROLLBACK TRANSACTION;      -- undo: Neha and Pooja are back to 82000
-- or COMMIT TRANSACTION;  to make it permanent
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- SQL Server is an RDBMS; T-SQL is its dialect of SQL with variables, control flow, `TOP` and `TRY...CATCH`.
- Developer edition is free with all Enterprise features but cannot be used in production; Express is free for production with a 10 GB per-database limit.
- Azure SQL Database is a single managed database: no `USE`, no SQL Agent, no cross-database queries by default.
- Hierarchy: instance → database → schema → object. Always schema-qualify (`dbo.Employees`).
- `master` holds instance metadata, `model` is the template, `msdb` holds Agent jobs and backup history, `tempdb` is rebuilt at every restart.
- `GO` is a client batch separator, not T-SQL. Variables die at `GO`; `CREATE VIEW/PROCEDURE/FUNCTION/TRIGGER` must start a batch.
- Logical order: FROM → WHERE → GROUP BY → HAVING → SELECT → DISTINCT → ORDER BY → TOP. Aliases work only in `ORDER BY`.
- `WHERE` filters rows, `HAVING` filters groups.
- End statements with `;`, it is required before `WITH` (CTE) and `THROW` and after `MERGE`.

**Cheat sheet**

```sql
SELECT @@VERSION;                                  -- version string
SELECT SERVERPROPERTY('Edition');                  -- edition
SELECT DB_NAME();                                  -- current database
SELECT name FROM sys.databases;                    -- all databases
USE TechNotesDb;                                   -- switch database (not in Azure SQL DB)
GO                                                 -- end of batch (client command)

-- Logical order: FROM > WHERE > GROUP BY > HAVING > SELECT > ORDER BY > TOP
SELECT   DeptId, COUNT(*) AS Cnt
FROM     dbo.Employees
WHERE    Salary > 50000
GROUP BY DeptId
HAVING   COUNT(*) > 1
ORDER BY Cnt DESC;

-- DDL  CREATE / ALTER / DROP / TRUNCATE
-- DML  INSERT / UPDATE / DELETE / MERGE
-- DQL  SELECT
-- DCL  GRANT / REVOKE / DENY
-- TCL  BEGIN TRAN / COMMIT / ROLLBACK / SAVE TRAN
```

**Checklist**

- [ ] Install SQL Server Developer (or Docker image) and connect with SSMS or VS Code
- [ ] Create TechNotesDb from the "Sample Database" page
- [ ] Name the four system databases and what each stores
- [ ] Explain instance, database, schema and object, and write a three-part name
- [ ] Show why a variable is lost after `GO`
- [ ] Write the logical processing order from memory and explain why an alias fails in `WHERE`
- [ ] Explain `WHERE` vs `HAVING` with an example
- [ ] Give one statement for each of DDL, DML, DQL, DCL, TCL

**Interview questions (short answers)**

1. **What is an RDBMS?** Software that stores data in related tables of rows and columns, enforces keys and constraints, and supports SQL and ACID transactions.
2. **SQL vs T-SQL?** SQL is the ANSI standard; T-SQL is Microsoft's extension with variables, control flow, `TOP`, `TRY...CATCH` and extra functions.
3. **What does ACID stand for?** Atomicity, Consistency, Isolation, Durability.
4. **Developer vs Express edition?** Developer has every Enterprise feature but is for non-production only; Express is free for production but limited (10 GB per database, small CPU/memory, no Agent).
5. **Azure SQL Database vs Managed Instance?** SQL Database is a single managed database; Managed Instance is a near-complete managed SQL Server instance with Agent and cross-database queries.
6. **What are the system databases?** `master` (instance metadata), `model` (template for new databases), `msdb` (Agent jobs, backup history), `tempdb` (temporary objects, recreated on restart).
7. **What happens if you add a table to `model`?** Every database created afterwards contains that table.
8. **Is `GO` a T-SQL statement?** No, it is a batch separator interpreted by client tools; the server never sees it.
9. **What is a schema?** A namespace within a database that groups objects and is a security boundary; `dbo` is the default.
10. **What is the logical processing order of a SELECT?** FROM, WHERE, GROUP BY, HAVING, SELECT, DISTINCT, ORDER BY, TOP/OFFSET.
11. **Why can't you use a SELECT alias in WHERE?** WHERE is evaluated before SELECT, so the alias does not exist yet; ORDER BY runs after SELECT so it can.
12. **WHERE vs HAVING?** WHERE filters individual rows before grouping and cannot use aggregates; HAVING filters groups after GROUP BY.
13. **Is TRUNCATE DDL or DML?** DDL: it deallocates data pages and requires ALTER permission, though it can be rolled back inside a transaction.
14. **GRANT vs DENY vs REVOKE?** GRANT gives a permission, DENY explicitly blocks it (overrides grants), REVOKE removes a previous GRANT or DENY.
15. **What are .mdf and .ldf files?** The primary data file and the transaction log file of a database.
