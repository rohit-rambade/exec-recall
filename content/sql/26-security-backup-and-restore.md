# Security, Backup & Restore

The two jobs that protect a database: controlling **who can do what** (authentication, logins and users, roles, permissions, injection defence, row-level security, masking, encryption) and making sure data **can be recovered** (recovery models, full/differential/log backups, restore sequences, point-in-time restore, a backup strategy).

All examples use the `TechNotesDb` tables from the **Sample Database** page. Passwords shown are placeholders; never put real passwords in scripts or source control.

## 1. Authentication Modes

Authentication answers **"who are you?"**. It happens at the **server (instance)** level.

| Mode | How users prove identity | Notes |
| --- | --- | --- |
| **Windows authentication** | Their Windows / Active Directory account (Kerberos or NTLM) | Default and recommended: no passwords in connection strings, central password policy, group-based access |
| **Mixed mode** (SQL Server and Windows) | Windows accounts **or** SQL logins with a name + password stored in SQL Server | Needed for non-Windows clients, some apps, containers on Linux |
| **Microsoft Entra ID** (formerly Azure AD) | Cloud identities, MFA, managed identities | Azure SQL, and SQL Server 2022+ on-premises (Arc-enabled) |

```sql
-- Which mode is the server in?  1 = Windows only, 0 = mixed
SELECT SERVERPROPERTY('IsIntegratedSecurityOnly');
```

Changing the mode is done in SSMS (Server Properties > Security) and needs a service restart.

**Hardening tips:** if mixed mode is on, disable or rename `sa` and give it a strong password; enforce password policy (`CHECK_POLICY = ON`); prefer Windows groups or Entra groups over individual accounts.

## 2. Logins vs Users

| | Login | User |
| --- | --- | --- |
| Level | **Server** (instance) | **Database** |
| Purpose | Lets you **connect** to the instance | Lets you **access one database** |
| Stored in | `master` (`sys.server_principals`) | Each database (`sys.database_principals`) |
| Permissions | Server-wide (create databases, view server state...) | Objects inside the database (tables, procedures...) |
| Typical mapping | One login | One user per database it needs, mapped to that login |

```sql
-- Server level
CREATE LOGIN [CORP\ClaimsTeam] FROM WINDOWS;                  -- a Windows group
CREATE LOGIN ClaimsApp WITH PASSWORD = N'<StrongPasswordHere>',
             CHECK_POLICY = ON, DEFAULT_DATABASE = TechNotesDb;

-- Database level
USE TechNotesDb;
CREATE USER ClaimsApp     FOR LOGIN ClaimsApp;               -- name can differ from the login
CREATE USER ClaimsTeam    FOR LOGIN [CORP\ClaimsTeam];
CREATE USER ReportReader  WITHOUT LOGIN;                     -- for EXECUTE AS / testing only
```

**Special principals**

- `sa`: built-in SQL login, member of `sysadmin`.
- `dbo`: the database owner user; members of `sysadmin` map to `dbo` in every database.
- `guest`: lets logins without a user into a database; keep it disabled in user databases.
- `public`: role every login/user belongs to; don't grant it anything sensitive.

**Orphaned users:** after restoring a database on another server, SQL logins' SIDs may not match, so users lose their login.

```sql
-- Find and fix orphaned users
SELECT dp.name FROM sys.database_principals dp
LEFT JOIN sys.server_principals sp ON sp.sid = dp.sid
WHERE dp.type = 'S' AND sp.sid IS NULL AND dp.authentication_type = 1;

ALTER USER ClaimsApp WITH LOGIN = ClaimsApp;
```

**Contained database users** (`CREATE USER x WITH PASSWORD = ...` in a contained database, or Entra users in Azure SQL) authenticate at the database level with no login, so the database moves between servers cleanly.

## 3. Server Roles and Database Roles

Roles are groups of permissions. Add principals to roles instead of granting permissions one by one.

### Fixed server roles

| Role | Can do |
| --- | --- |
| `sysadmin` | **Anything** on the instance; bypasses all permission checks |
| `securityadmin` | Manage logins and their permissions (effectively near-sysadmin; treat carefully) |
| `serveradmin` | Change server configuration, shut down |
| `dbcreator` | Create, alter, drop, restore databases |
| `processadmin` | `KILL` sessions |
| `bulkadmin` | Run `BULK INSERT` |
| `diskadmin`, `setupadmin` | Disk files; linked servers |
| `public` | Every login; default permissions |

SQL Server 2022 adds granular fixed roles such as `##MS_ServerStateReader##`, `##MS_DefinitionReader##` and `##MS_DatabaseConnector##` so monitoring tools don't need `sysadmin`.

### Fixed database roles

| Role | Can do |
| --- | --- |
| `db_owner` | Everything in the database, including dropping it |
| `db_datareader` | `SELECT` on all tables and views |
| `db_datawriter` | `INSERT`, `UPDATE`, `DELETE` on all tables and views |
| `db_ddladmin` | Run any DDL (create/alter/drop objects) |
| `db_securityadmin` | Manage roles and permissions |
| `db_accessadmin` | Add/remove database users |
| `db_backupoperator` | Back up the database |
| `db_denydatareader` / `db_denydatawriter` | Explicitly **deny** reading / writing all data |
| `public` | Every user |

```sql
ALTER SERVER ROLE dbcreator ADD MEMBER [CORP\DbaJuniors];
ALTER ROLE db_datareader ADD MEMBER ReportReader;
ALTER ROLE db_datareader DROP MEMBER ReportReader;

-- Who is in which database role?
SELECT r.name AS role_name, m.name AS member_name
FROM   sys.database_role_members rm
JOIN   sys.database_principals r ON r.principal_id = rm.role_principal_id
JOIN   sys.database_principals m ON m.principal_id = rm.member_principal_id;
```

Note `db_datareader` and `db_datawriter` don't include `EXECUTE` on procedures.

### Custom (user-defined) database roles

Model roles on **job functions**, not on people.

```sql
CREATE ROLE ClaimsProcessor;

GRANT SELECT ON dbo.Claims    TO ClaimsProcessor;
GRANT SELECT ON dbo.Policies  TO ClaimsProcessor;
GRANT SELECT ON dbo.Hospitals TO ClaimsProcessor;
GRANT UPDATE (Status, ApprovedAmount) ON dbo.Claims TO ClaimsProcessor;   -- column-level
GRANT EXECUTE ON dbo.usp_ApproveClaim TO ClaimsProcessor;

ALTER ROLE ClaimsProcessor ADD MEMBER ClaimsTeam;
```

Members can now read claims and change only `Status` and `ApprovedAmount`, not `Amount` or `PolicyId`.

## 4. GRANT, DENY and REVOKE

| Statement | Effect |
| --- | --- |
| `GRANT` | Gives a permission |
| `DENY` | Explicitly blocks a permission; **wins over any GRANT** (direct or via roles) |
| `REVOKE` | Removes a previous GRANT **or** DENY (back to "not set") |

```sql
GRANT SELECT ON dbo.Employees TO ReportReader;
DENY  SELECT ON dbo.Employees TO ReportReader;      -- DENY wins: SELECT now fails
REVOKE SELECT ON dbo.Employees FROM ReportReader;   -- removes the DENY; it had replaced the GRANT, so nothing is left

-- Let the grantee pass the permission on
GRANT SELECT ON dbo.Claims TO ClaimsProcessor WITH GRANT OPTION;
REVOKE SELECT ON dbo.Claims FROM ClaimsProcessor CASCADE;   -- also removes what they granted on
```

**DENY precedence example**

```sql
-- ReportReader is in db_datareader (can read every table) ...
ALTER ROLE db_datareader ADD MEMBER ReportReader;
-- ... but must not see salaries
DENY SELECT ON dbo.Employees (Salary) TO ReportReader;

EXECUTE AS USER = 'ReportReader';
SELECT Name, DeptId FROM dbo.Employees;      -- OK: 9 rows
SELECT Name, Salary FROM dbo.Employees;      -- Msg 230: SELECT permission denied on column 'Salary'
SELECT * FROM dbo.Employees;                 -- also fails (includes Salary)
REVERT;
```

**Points**

- Permissions are **cumulative**: a user gets the union of their own and all their roles' grants, minus any DENY.
- DENY doesn't affect `sysadmin` members or the object owner, because they skip permission checks.
- Quirk: a **column-level GRANT overrides a table-level DENY** (kept for backward compatibility; changed if the "common criteria compliance" option is on).
- Check effective permissions:

```sql
SELECT * FROM fn_my_permissions('dbo.Claims', 'OBJECT');          -- for the current user
EXECUTE AS USER = 'ClaimsApp';
SELECT HAS_PERMS_BY_NAME('dbo.Claims', 'OBJECT', 'UPDATE');         -- 1 or 0
REVERT;
```

## 5. Schema-Level Permissions

A **schema** is a namespace/container for objects (`dbo.Claims`, `reporting.vClaimSummary`). Granting on a schema covers every current **and future** object in it, which is much easier to manage than per-object grants.

```sql
CREATE SCHEMA reporting AUTHORIZATION dbo;
GO
CREATE VIEW reporting.vClaimsByHospital AS
SELECT h.Name AS Hospital, COUNT(c.ClaimId) AS Claims, SUM(c.Amount) AS Claimed
FROM   dbo.Hospitals h
LEFT JOIN dbo.Claims c ON c.HospitalId = h.HospitalId
GROUP BY h.Name;
GO

CREATE ROLE ReportReaders;
GRANT SELECT  ON SCHEMA::reporting TO ReportReaders;   -- all views in reporting
GRANT EXECUTE ON SCHEMA::dbo       TO ClaimsProcessor; -- all procedures in dbo

-- SELECT * FROM reporting.vClaimsByHospital;
-- Apollo Plus 2 310000 | City Care 3 145000 | Lifeline 2 150000 | Sunrise 0 NULL
```

A common design: application tables in `dbo` with **no direct access**, and the app role granted `EXECUTE` on a schema of procedures plus `SELECT` on a schema of views.

## 6. Least Privilege and Ownership Chaining

### Least privilege

Give every principal the **minimum** permissions it needs, and nothing "just in case".

- The application login is **not** `sysadmin` or `db_owner`. Ideally it only has `EXECUTE` on procedures (and maybe `SELECT` on views).
- Separate logins for the web app, reporting, ETL jobs and admins.
- Use Windows/Entra **groups** and custom roles, not individual grants.
- Disable `sa`; don't share admin accounts; audit who is in `sysadmin`.
- Review permissions regularly; remove leavers' logins.

### Ownership chaining

When a procedure or view accesses another object with the **same owner**, SQL Server **skips** the permission check on the inner object. Only `EXECUTE` (or `SELECT` on the view) is checked.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_ClaimsForPatient @PatientId INT
AS
    SELECT c.ClaimId, c.ClaimDate, c.Amount, c.Status
    FROM   dbo.Claims c
    JOIN   dbo.Policies p ON p.PolicyId = c.PolicyId
    WHERE  p.PatientId = @PatientId;
GO

GRANT EXECUTE ON dbo.usp_ClaimsForPatient TO ClaimsApp;   -- no SELECT on Claims/Policies

EXECUTE AS USER = 'ClaimsApp';
EXEC dbo.usp_ClaimsForPatient 101;     -- works: 1001 (45000 Settled), 1002 (120000 Pending)
SELECT * FROM dbo.Claims;              -- Msg 229: SELECT permission denied
REVERT;
```

This is why stored procedures and views are a **security boundary**: users can only do what the module allows.

**The chain breaks when:**

- The objects have **different owners** (e.g. `dbo.proc` reads `sales.table` owned by another user).
- The procedure uses **dynamic SQL** (`EXEC(@sql)` / `sp_executesql`): it runs as a separate batch with the **caller's** permissions.
- Access crosses databases (cross-database chaining is off by default).

**Fixes:** `EXECUTE AS OWNER` on the procedure, or better, **module signing** with a certificate, which grants exactly the needed permissions to the code rather than to users.

## 7. SQL Injection Defence

SQL injection happens when user input is **concatenated** into SQL text and changes the query's meaning.

```sql
-- VULNERABLE procedure: builds SQL by concatenation
CREATE OR ALTER PROCEDURE dbo.usp_FindPatient_Bad @Name VARCHAR(100)
AS
    DECLARE @sql NVARCHAR(MAX) = N'SELECT PatientId, Name FROM dbo.Patients WHERE Name = ''' + @Name + N'''';
    EXEC (@sql);
GO

EXEC dbo.usp_FindPatient_Bad 'Ravi Kumar';         -- 1 row: 101 Ravi Kumar
EXEC dbo.usp_FindPatient_Bad 'x'' OR 1=1 --';      -- all 5 patients!
-- Executed SQL: ... WHERE Name = 'x' OR 1=1 --'
-- An attacker could also inject '; DROP TABLE Claims; --
```

```sql
-- SAFE: parameterised dynamic SQL
CREATE OR ALTER PROCEDURE dbo.usp_FindPatient @Name VARCHAR(50)
AS
    EXEC sp_executesql
         N'SELECT PatientId, Name FROM dbo.Patients WHERE Name = @Name',
         N'@Name VARCHAR(50)',
         @Name = @Name;
GO

EXEC dbo.usp_FindPatient 'x'' OR 1=1 --';          -- 0 rows: the whole string is just a value
```

**Defence checklist**

| Defence | Detail |
| --- | --- |
| **Parameters everywhere** | `sp_executesql` with parameters in T-SQL; `SqlParameter` / Dapper / EF Core in .NET. Never concatenate values |
| **`QUOTENAME` for identifiers** | Table/column names can't be parameters; validate against a whitelist and wrap with `QUOTENAME(@col)` |
| **Least privilege** | Even if injection happens, an `EXECUTE`-only login can't drop tables or read other data |
| **Avoid dynamic SQL** | Use static SQL unless you truly need dynamic sorting/filtering |
| Validate input | Length, type, allowed values, as an extra layer (not the main defence) |
| Don't leak errors | Show generic messages to users; log details server side |

```sql
-- Dynamic ORDER BY done safely
DECLARE @SortCol SYSNAME = N'Amount';
IF @SortCol NOT IN (N'ClaimDate', N'Amount', N'Status') THROW 50100, 'Invalid sort column', 1;
DECLARE @sql NVARCHAR(MAX) = N'SELECT ClaimId, ClaimDate, Amount, Status FROM dbo.Claims ORDER BY '
                             + QUOTENAME(@SortCol) + N' DESC;';
EXEC sp_executesql @sql;    -- 1005 250000, 1002 120000, 1004 85000, 1006 60000, ...
```

## 8. Row-Level Security and Dynamic Data Masking

### Row-level security (SQL Server 2016+)

RLS filters rows **automatically** based on who is querying, using an inline table-valued function as a **predicate**. Example: hospital staff should only see their own hospital's claims.

```sql
CREATE SCHEMA Security;
GO
CREATE FUNCTION Security.fn_ClaimHospitalFilter (@HospitalId INT)
RETURNS TABLE
WITH SCHEMABINDING
AS
RETURN
    SELECT 1 AS Allowed
    WHERE  @HospitalId = CAST(SESSION_CONTEXT(N'HospitalId') AS INT)
       OR  IS_MEMBER('db_owner') = 1;              -- admins see everything
GO

CREATE SECURITY POLICY Security.ClaimHospitalPolicy
    ADD FILTER PREDICATE Security.fn_ClaimHospitalFilter(HospitalId) ON dbo.Claims,
    ADD BLOCK  PREDICATE Security.fn_ClaimHospitalFilter(HospitalId) ON dbo.Claims AFTER INSERT
    WITH (STATE = ON);
GO

-- The app sets the hospital after opening the connection (as a non-admin user)
EXEC sp_set_session_context @key = N'HospitalId', @value = 1, @read_only = 1;
SELECT ClaimId, Amount FROM dbo.Claims;        -- 1001 45000, 1004 85000, 1007 15000 (City Care only)
SELECT COUNT(*) FROM dbo.Claims;               -- 3, not 7
```

- **Filter predicates** silently hide rows from `SELECT`, `UPDATE`, `DELETE`.
- **Block predicates** stop writes that would violate the rule (e.g. inserting a claim for another hospital).
- Works transparently for every query, report and ORM. Index the predicate column for performance.

### Dynamic data masking (SQL Server 2016+)

DDM hides part of a column's value in query results for users without the `UNMASK` permission. The stored data is unchanged.

```sql
ALTER TABLE dbo.Patients
    ALTER COLUMN Name ADD MASKED WITH (FUNCTION = 'partial(1, "XXXX", 0)');   -- first letter + XXXX
ALTER TABLE dbo.Patients
    ALTER COLUMN DOB  ADD MASKED WITH (FUNCTION = 'default()');               -- dates -> 1900-01-01
ALTER TABLE dbo.Employees
    ALTER COLUMN Email ADD MASKED WITH (FUNCTION = 'email()');                 -- aXXX@XXXX.com

EXECUTE AS USER = 'ReportReader';              -- has SELECT, no UNMASK
SELECT PatientId, Name, DOB, City FROM dbo.Patients;
REVERT;
```

```text
PatientId  Name   DOB         City
101        RXXXX  1900-01-01  Pune
102        SXXXX  1900-01-01  Mumbai
103        AXXXX  1900-01-01  Delhi
104        KXXXX  1900-01-01  Pune
105        IXXXX  1900-01-01  Mumbai
```

| Mask function | Example output |
| --- | --- |
| `default()` | `xxxx` for strings, `0` for numbers, `1900-01-01` for dates |
| `email()` | `aXXX@XXXX.com` |
| `partial(prefix, "pad", suffix)` | `partial(1,"XXXX",0)` on 'Ravi Kumar' gives `RXXXX` |
| `random(low, high)` | A random number in the range |

```sql
GRANT UNMASK TO ClaimsProcessor;                                  -- see real values
GRANT UNMASK ON dbo.Patients(Name) TO ClaimsProcessor;            -- SQL Server 2022: column-level
```

**Limitation:** masking is a **presentation** feature, not encryption. A user with `SELECT` can still infer values with filters such as `WHERE Name LIKE 'Ravi%'`. Combine it with proper permissions.

## 9. Encryption: TDE and Always Encrypted (Briefly)

| Feature | Protects | Where data is decrypted | Who can see plaintext |
| --- | --- | --- | --- |
| **TLS** (`Encrypt=True` in connection strings) | Data **in transit** | At each end of the connection | Server and client |
| **Transparent Data Encryption (TDE)** | Data **at rest**: data files, log files, **backups**, tempdb | Inside SQL Server, transparently | Anyone with query permissions, including DBAs |
| **Backup encryption** | Backup files only | On restore | Anyone who can restore with the certificate |
| **Always Encrypted** (2016+; secure enclaves 2019+) | Chosen **columns**, end to end | Only in the **client driver** that holds the column master key | Only the application; **not** DBAs or SQL Server itself |

```sql
-- TDE outline
USE master;
CREATE MASTER KEY ENCRYPTION BY PASSWORD = N'<StrongPasswordHere>';
CREATE CERTIFICATE TdeCert WITH SUBJECT = 'TDE certificate';
BACKUP CERTIFICATE TdeCert TO FILE = N'D:\Keys\TdeCert.cer'
    WITH PRIVATE KEY (FILE = N'D:\Keys\TdeCert.pvk', ENCRYPTION BY PASSWORD = N'<AnotherPassword>');

USE TechNotesDb;
CREATE DATABASE ENCRYPTION KEY WITH ALGORITHM = AES_256 ENCRYPTION BY SERVER CERTIFICATE TdeCert;
ALTER DATABASE TechNotesDb SET ENCRYPTION ON;
```

**Back up the TDE certificate and private key.** Without it, the encrypted database and its backups cannot be restored on any other server. TDE is available in Standard edition from SQL Server 2019.

**Always Encrypted** suits columns like national ID numbers: `Deterministic` encryption allows equality lookups; `Randomized` is stronger but can't be searched (unless using secure enclaves). The .NET client enables it with `Column Encryption Setting=Enabled` in the connection string.

## 10. Recovery Models

The recovery model controls how the **transaction log** is managed and therefore which restores are possible.

| | SIMPLE | FULL | BULK_LOGGED |
| --- | --- | --- | --- |
| Log backups | Not possible | **Required** | Required |
| Log truncation | Automatic at checkpoint | Only after a log backup | Only after a log backup |
| Point-in-time restore | No, only to the last full/diff backup | **Yes**, to any moment | Yes, except within a log backup containing bulk operations |
| Data loss on failure | Everything since the last full/diff backup | Usually none (with tail-log backup) | Possibly the bulk operations period |
| Bulk operations (`BULK INSERT`, `SELECT INTO`, index rebuild) | Minimally logged | Fully logged | **Minimally logged** (faster, smaller log) |
| Typical use | Dev/test, read-mostly, data you can reload | **Production OLTP** | Temporarily, during big loads, then back to FULL |

```sql
SELECT name, recovery_model_desc, log_reuse_wait_desc FROM sys.databases WHERE name = 'TechNotesDb';
ALTER DATABASE TechNotesDb SET RECOVERY FULL;
```

**Classic production problem:** a database in FULL recovery with **no log backups**. The log can never truncate and grows until the disk fills. `log_reuse_wait_desc = LOG_BACKUP` tells you why. Fix: schedule log backups (shrinking the log is not a fix).

After switching from SIMPLE to FULL, take a **full backup** to start the log chain; until then the database behaves as if still in SIMPLE.

## 11. Backup Types

| Type | Contains | Depends on | Size / speed |
| --- | --- | --- | --- |
| **Full** | Entire database + enough log to make it consistent | Nothing | Largest, slowest |
| **Differential** | Extents changed **since the last full** backup (cumulative) | The last full | Grows during the week |
| **Transaction log** | All log records since the last **log** backup | Unbroken chain back to a full | Small, frequent |
| **Copy-only** | Full or log backup that **doesn't** disturb the sequence | - | For ad hoc copies (e.g. refresh test) |
| **Tail-log** | Log not yet backed up at the moment of failure | Last log backup | Taken before restoring |
| File / filegroup | Part of a very large database | - | VLDB strategies |

```sql
-- Full backup
BACKUP DATABASE TechNotesDb
TO DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak'
WITH COMPRESSION, CHECKSUM, INIT, STATS = 10,
     NAME = N'TechNotesDb weekly full';

-- Differential
BACKUP DATABASE TechNotesDb
TO DISK = N'D:\Backups\TechNotesDb_DIFF_20251209.bak'
WITH DIFFERENTIAL, COMPRESSION, CHECKSUM, INIT;

-- Log
BACKUP LOG TechNotesDb
TO DISK = N'D:\Backups\TechNotesDb_LOG_20251209_1015.trn'
WITH COMPRESSION, CHECKSUM, INIT;

-- Copy-only (doesn't reset the differential base)
BACKUP DATABASE TechNotesDb TO DISK = N'D:\Backups\TechNotesDb_copy.bak' WITH COPY_ONLY, COMPRESSION;

-- To Azure Blob Storage (or S3-compatible storage in SQL Server 2022)
BACKUP DATABASE TechNotesDb TO URL = N'https://<account>.blob.core.windows.net/backups/TechNotesDb.bak';
```

| Option | Meaning |
| --- | --- |
| `COMPRESSION` | Smaller, usually faster backups |
| `CHECKSUM` | Verifies page checksums while reading; writes a backup checksum |
| `INIT` / `NOINIT` | Overwrite / append to the file |
| `STATS = 10` | Progress message every 10% |
| `ENCRYPTION (ALGORITHM = AES_256, SERVER CERTIFICATE = c)` | Encrypted backup |

## 12. Restoring: NORECOVERY and RECOVERY

A restore sequence applies backups in order: **full -> latest differential -> every log backup after it**.

- `WITH NORECOVERY`: leave the database in the **Restoring** state so more backups can be applied. Uncommitted transactions are **not** rolled back yet.
- `WITH RECOVERY` (default): run recovery (roll back uncommitted work) and bring the database **online**. No more backups can be applied after this.
- `WITH STANDBY = 'undo file'`: read-only between restores (log shipping reporting).

```sql
USE master;

-- 0. If the database is still accessible, back up the tail of the log first
BACKUP LOG TechNotesDb TO DISK = N'D:\Backups\TechNotesDb_TAIL.trn' WITH NORECOVERY;  -- DB goes to Restoring
-- (use WITH NO_TRUNCATE if the data files are damaged)

-- 1. Full
RESTORE DATABASE TechNotesDb FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak'
WITH NORECOVERY, REPLACE;

-- 2. Latest differential
RESTORE DATABASE TechNotesDb FROM DISK = N'D:\Backups\TechNotesDb_DIFF_20251209.bak'
WITH NORECOVERY;

-- 3. Every log backup after that differential, in order
RESTORE LOG TechNotesDb FROM DISK = N'D:\Backups\TechNotesDb_LOG_20251209_1015.trn' WITH NORECOVERY;
RESTORE LOG TechNotesDb FROM DISK = N'D:\Backups\TechNotesDb_LOG_20251209_1030.trn' WITH NORECOVERY;
RESTORE LOG TechNotesDb FROM DISK = N'D:\Backups\TechNotesDb_TAIL.trn'              WITH NORECOVERY;

-- 4. Bring it online
RESTORE DATABASE TechNotesDb WITH RECOVERY;
```

**Forgot the last `WITH RECOVERY`?** The database sits in "Restoring..." forever; just run step 4.

**Restore as a copy with a new name** (to recover rows without touching production):

```sql
RESTORE FILELISTONLY FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak';   -- logical file names

RESTORE DATABASE TechNotesDb_Copy
FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak'
WITH MOVE N'TechNotesDb'     TO N'D:\Data\TechNotesDb_Copy.mdf',
     MOVE N'TechNotesDb_log' TO N'D:\Data\TechNotesDb_Copy_log.ldf',
     RECOVERY;
```

## 13. Point-in-Time Restore

FULL recovery plus log backups lets you restore to **just before** a mistake.

**Scenario:** at **14:30 on 9 Dec 2025** someone ran `DELETE FROM Claims;` without a `WHERE` clause. All 7 claims are gone. Log backups run every 15 minutes.

```sql
USE master;

-- Restore a copy up to 14:29:59, then copy the rows back
RESTORE DATABASE TechNotesDb_PIT
FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak'
WITH MOVE N'TechNotesDb'     TO N'D:\Data\TechNotesDb_PIT.mdf',
     MOVE N'TechNotesDb_log' TO N'D:\Data\TechNotesDb_PIT_log.ldf',
     NORECOVERY;

RESTORE DATABASE TechNotesDb_PIT FROM DISK = N'D:\Backups\TechNotesDb_DIFF_20251209.bak' WITH NORECOVERY;

-- ...apply each log backup taken before 14:30 WITH NORECOVERY...

RESTORE LOG TechNotesDb_PIT
FROM DISK = N'D:\Backups\TechNotesDb_LOG_20251209_1445.trn'    -- the log backup that covers 14:30
WITH STOPAT = '2025-12-09T14:29:59', RECOVERY;

-- Put the deleted rows back
INSERT INTO TechNotesDb.dbo.Claims
SELECT * FROM TechNotesDb_PIT.dbo.Claims;                       -- 7 rows
```

**Points**

- `STOPAT` needs FULL recovery (or BULK_LOGGED with no bulk operations in that log backup).
- You can also stop at a **marked transaction** (`BEGIN TRAN m WITH MARK`, then `STOPATMARK = 'm'`) or a specific LSN.
- Restoring to a copy is usually safer than overwriting production: it keeps the good changes made after 14:30.
- Find the exact time of the bad statement with `fn_dblog` / `fn_dump_dblog` if you don't know it.

## 14. A Backup Strategy Example

Start from the business requirements:

- **RPO** (Recovery Point Objective): how much data can we lose? e.g. 15 minutes.
- **RTO** (Recovery Time Objective): how long can we be down? e.g. 1 hour.

**Example plan for TechNotesDb (FULL recovery)**

| Backup | Schedule | Retention |
| --- | --- | --- |
| Full | Sunday 01:00 | 4 weeks |
| Differential | Monday-Saturday 01:00 | 2 weeks |
| Log | Every 15 minutes | 2 weeks |
| `DBCC CHECKDB` | Weekly, before the full backup | - |
| Test restore to another server | Weekly / monthly | - |

```mermaid
flowchart LR
    F["Sun 01:00<br/>FULL"] --> D["Wed 01:00<br/>DIFF (latest)"]
    D --> L1["Wed 01:15 LOG"] --> L2["... every 15 min ..."] --> L3["Wed 10:15 LOG"]
    L3 --> T["Wed 10:20<br/>TAIL-LOG"] --> R["RESTORE ... WITH RECOVERY"]
```

**Failure on Wednesday at 10:20:** take a tail-log backup, then restore Sunday's full, Wednesday's differential (skip Monday's and Tuesday's: the differential is cumulative), every log backup from 01:15 to 10:15, then the tail-log, then `RECOVERY`. Data loss: none if the tail-log backup succeeded, otherwise up to 5 minutes.

**Good practice**

- Follow **3-2-1**: 3 copies, 2 different media, 1 offsite (cloud/another site). Keep backups off the database server.
- Use `CHECKSUM` and `COMPRESSION`; encrypt backups that leave the building.
- **A backup you've never restored is not a backup.** Test restores regularly and time them against the RTO.
- Back up system databases (`master`, `msdb`) and the TDE certificate too.
- Use SQL Server Agent jobs, Maintenance Plans or well-known scripts (for example Ola Hallengren's maintenance solution) to schedule and clean up.

## 15. Verifying Backups

```sql
-- Is the backup file readable and complete? (does NOT restore the data)
RESTORE VERIFYONLY FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak' WITH CHECKSUM;
-- The backup set on file 1 is valid.

-- What's inside the file?
RESTORE HEADERONLY   FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak';  -- type, dates, LSNs
RESTORE FILELISTONLY FROM DISK = N'D:\Backups\TechNotesDb_FULL_20251207.bak';  -- data/log files

-- Backup history from msdb
SELECT TOP (20) database_name,
       CASE type WHEN 'D' THEN 'Full' WHEN 'I' THEN 'Diff' WHEN 'L' THEN 'Log' END AS backup_type,
       backup_start_date, backup_finish_date,
       CAST(compressed_backup_size / 1048576.0 AS DECIMAL(10,2)) AS size_mb
FROM   msdb.dbo.backupset
WHERE  database_name = 'TechNotesDb'
ORDER BY backup_finish_date DESC;
```

`VERIFYONLY` checks the backup structure (and checksums if present) but can't prove the data inside is free of logical corruption. Only an actual restore followed by `DBCC CHECKDB` proves that.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Authentication = who you are (Windows or SQL logins); authorization = what you can do (permissions).
- Logins are server-level and let you connect; users are database-level and map to logins.
- Use roles (fixed or custom) instead of granting permissions to individuals.
- DENY beats GRANT; REVOKE removes either. `sysadmin` and owners bypass checks.
- Grant at schema level to cover current and future objects.
- Ownership chaining lets procedures/views access tables without direct permissions; dynamic SQL breaks it.
- Defend against SQL injection with parameters, `QUOTENAME` + whitelists, and least privilege.
- RLS filters rows per user; DDM masks values in results but is not encryption.
- TDE encrypts at rest (back up the certificate); Always Encrypted hides data even from DBAs.
- Recovery model: SIMPLE (no log backups), FULL (point-in-time), BULK_LOGGED (minimal logging for bulk loads).
- Restore order: full, latest diff, all later logs (NORECOVERY), finish WITH RECOVERY.
- Take a tail-log backup before restoring; test restores regularly.

**Cheat sheet**

```sql
-- Principals
CREATE LOGIN AppLogin WITH PASSWORD = N'<pwd>', CHECK_POLICY = ON;
CREATE LOGIN [CORP\Group] FROM WINDOWS;
CREATE USER AppUser FOR LOGIN AppLogin;
ALTER SERVER ROLE dbcreator ADD MEMBER [CORP\Group];
CREATE ROLE ClaimsProcessor;  ALTER ROLE ClaimsProcessor ADD MEMBER AppUser;

-- Permissions
GRANT SELECT, INSERT ON dbo.Claims TO ClaimsProcessor;
GRANT UPDATE (Status) ON dbo.Claims TO ClaimsProcessor;
GRANT EXECUTE ON SCHEMA::dbo TO ClaimsProcessor;
DENY  SELECT ON dbo.Employees (Salary) TO ReportReader;
REVOKE SELECT ON dbo.Claims FROM ClaimsProcessor;
EXECUTE AS USER = 'AppUser';  /* test */  REVERT;

-- Safe dynamic SQL
EXEC sp_executesql N'SELECT * FROM dbo.Patients WHERE Name = @n', N'@n VARCHAR(50)', @n = @Name;

-- Masking / RLS
ALTER TABLE dbo.Patients ALTER COLUMN Name ADD MASKED WITH (FUNCTION = 'partial(1,"XXXX",0)');
CREATE SECURITY POLICY p ADD FILTER PREDICATE fn(HospitalId) ON dbo.Claims WITH (STATE = ON);

-- Recovery model and backups
ALTER DATABASE TechNotesDb SET RECOVERY FULL;
BACKUP DATABASE TechNotesDb TO DISK = N'...full.bak' WITH COMPRESSION, CHECKSUM, INIT;
BACKUP DATABASE TechNotesDb TO DISK = N'...diff.bak' WITH DIFFERENTIAL;
BACKUP LOG      TechNotesDb TO DISK = N'...log.trn';
BACKUP LOG      TechNotesDb TO DISK = N'...tail.trn' WITH NORECOVERY;

-- Restore
RESTORE DATABASE TechNotesDb FROM DISK = N'...full.bak' WITH NORECOVERY, REPLACE;
RESTORE DATABASE TechNotesDb FROM DISK = N'...diff.bak' WITH NORECOVERY;
RESTORE LOG      TechNotesDb FROM DISK = N'...log.trn'  WITH STOPAT = '2025-12-09T14:29:59', RECOVERY;
RESTORE VERIFYONLY FROM DISK = N'...full.bak' WITH CHECKSUM;
```

**Checklist**

- [ ] Explain Windows vs mixed-mode authentication
- [ ] Create a login, a user mapped to it, and fix an orphaned user
- [ ] Name the main fixed server and database roles
- [ ] Build a custom role with column-level and schema-level permissions
- [ ] Show DENY overriding a role's GRANT, then REVOKE it
- [ ] Explain ownership chaining and why dynamic SQL breaks it
- [ ] Rewrite an injectable dynamic query with sp_executesql
- [ ] Set up a masked column and a row-level security filter
- [ ] Compare SIMPLE, FULL and BULK_LOGGED recovery models
- [ ] Write a full + diff + log restore sequence with a point-in-time STOPAT

**Interview questions (short answers)**

1. **Windows vs SQL authentication?** Windows uses AD accounts with no password in the connection string; SQL authentication uses a name and password stored in SQL Server. Windows is preferred.
2. **Login vs user?** A login connects to the server; a user grants access inside one database and is mapped to a login.
3. **What is an orphaned user?** A database user whose login SID doesn't exist on the server, typically after a restore; fix with `ALTER USER ... WITH LOGIN`.
4. **db_datareader vs db_owner?** db_datareader can only SELECT all tables/views; db_owner can do anything in the database.
5. **GRANT vs DENY vs REVOKE?** GRANT gives, DENY explicitly blocks and overrides grants, REVOKE removes a previous grant or deny.
6. **What is ownership chaining?** When a module and the objects it uses share an owner, only permission on the module is checked, so users need no direct table rights.
7. **How do you prevent SQL injection?** Parameterised queries (sp_executesql, SqlParameter), whitelist + QUOTENAME for identifiers, least privilege.
8. **What is row-level security?** A security policy with a predicate function that filters or blocks rows per user automatically (SQL Server 2016+).
9. **Is dynamic data masking secure?** No, it only masks results; users can infer values with WHERE clauses. It's a convenience, not encryption.
10. **TDE vs Always Encrypted?** TDE encrypts files at rest and is transparent to anyone who can query; Always Encrypted encrypts columns so only the client app with the key sees plaintext.
11. **What are the recovery models?** SIMPLE (log auto-truncated, no point-in-time), FULL (log backups, point-in-time), BULK_LOGGED (minimal logging for bulk operations).
12. **Full vs differential vs log backup?** Full = whole database; differential = changes since the last full; log = log records since the last log backup.
13. **NORECOVERY vs RECOVERY?** NORECOVERY keeps the database restoring so more backups can be applied; RECOVERY rolls back uncommitted work and brings it online.
14. **What is a tail-log backup?** A backup of the log not yet backed up, taken before a restore so no committed work is lost.
15. **Why does the log keep growing in FULL recovery?** No log backups are being taken, so the log can't be truncated (`log_reuse_wait_desc = LOG_BACKUP`).
