# Constraints & Keys

Constraints are rules the database enforces on every insert, update and delete, so bad data never gets in no matter which application writes it. This page covers NOT NULL, PRIMARY KEY, FOREIGN KEY (with cascade options), UNIQUE, CHECK and DEFAULT, naming and managing constraints, trusted vs untrusted constraints, and the vocabulary of keys (candidate, super, alternate, surrogate, natural, composite).

## 1. Why Constraints

- They protect **data integrity** at the source: every app, script and import obeys them.
- They document the model: reading the table definition tells you the rules.
- Trusted constraints help the **optimizer** (it can skip joins or checks it knows are redundant).

**Kinds of integrity**

| Integrity | Meaning | Enforced by |
| --- | --- | --- |
| Entity | Each row is uniquely identifiable | PRIMARY KEY, UNIQUE |
| Referential | References point to rows that exist | FOREIGN KEY |
| Domain | Values are in an allowed set or range | Data type, CHECK, NOT NULL, DEFAULT |

The sample database already uses most of them; see the "Sample Database" page. For example `Employees.Salary` has `CHECK (Salary > 0)` and `Employees.DeptId` references `Departments`.

## 2. NOT NULL

`NOT NULL` means a value is required. `NULL` means "unknown / not applicable", not zero or empty string.

```sql
INSERT INTO dbo.Departments (DeptId, Name, City) VALUES (6, 'Audit', NULL);
-- ERROR: Cannot insert the value NULL into column 'City', table 'TechNotesDb.dbo.Departments';
--        column does not allow nulls. INSERT fails.

INSERT INTO dbo.Departments (DeptId, Name, City) VALUES (6, 'Audit', '');   -- allowed: empty string is not NULL
DELETE FROM dbo.Departments WHERE DeptId = 6;
```

In the sample data, `Employees.DeptId`, `ManagerId` and `Email` are nullable on purpose (Sahil has no department and no email; Anita has no manager).

Make a nullable column NOT NULL (fails if any NULLs exist, so fix them first):

```sql
UPDATE dbo.Employees SET Email = 'sahil@example.com' WHERE Email IS NULL;   -- (1 row affected)
ALTER TABLE dbo.Employees ALTER COLUMN Email VARCHAR(100) NOT NULL;
-- undo for the sample data:
ALTER TABLE dbo.Employees ALTER COLUMN Email VARCHAR(100) NULL;
UPDATE dbo.Employees SET Email = NULL WHERE EmpId = 8;
```

`NOT NULL` is technically a column property, not a named constraint; you change it with `ALTER COLUMN`, not `DROP CONSTRAINT`.

## 3. PRIMARY KEY

A primary key uniquely identifies each row.

- Values must be **unique** and **NOT NULL** (columns are made NOT NULL automatically).
- **One** primary key per table.
- Creates a unique index, **clustered by default** (unless a clustered index already exists or you say `NONCLUSTERED`).
- Max 16 columns / 900 bytes for a clustered key (1,700 bytes for nonclustered, 2016+).

**Single-column key**

```sql
CREATE TABLE dbo.Insurers (
    InsurerId INT         NOT NULL CONSTRAINT PK_Insurers PRIMARY KEY,   -- inline, named
    Name      VARCHAR(50) NOT NULL
);

INSERT INTO dbo.Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate)
VALUES (2, 'Duplicate', 1, 1, 50000, '2025-01-01');
-- ERROR: Violation of PRIMARY KEY constraint 'PK__Employee__AF2DBB99...'.
--        Cannot insert duplicate key in object 'dbo.Employees'. The duplicate key value is (2).
```

Note the auto-generated name in the error: the sample script did not name its primary keys. Named constraints give clearer errors.

**Composite key** (more than one column together is unique)

```sql
CREATE TABLE dbo.EmployeeSkills (
    EmpId  INT         NOT NULL,
    Skill  VARCHAR(30) NOT NULL,
    Level  TINYINT     NOT NULL,
    CONSTRAINT PK_EmployeeSkills PRIMARY KEY (EmpId, Skill),
    CONSTRAINT FK_EmployeeSkills_Employees FOREIGN KEY (EmpId) REFERENCES dbo.Employees (EmpId)
);

INSERT INTO dbo.EmployeeSkills VALUES (2, 'SQL', 4), (2, 'C#', 5), (3, 'SQL', 3);   -- OK
INSERT INTO dbo.EmployeeSkills VALUES (2, 'SQL', 1);   -- ERROR: duplicate key value is (2, SQL)
```

Column order in a composite key matters for the index: `(EmpId, Skill)` supports seeks on `EmpId` alone, not on `Skill` alone.

**Nonclustered primary key** (when you want the clustered index elsewhere, e.g. on a GUID key)

```sql
CREATE TABLE dbo.Documents (
    DocId     UNIQUEIDENTIFIER NOT NULL CONSTRAINT PK_Documents PRIMARY KEY NONCLUSTERED,
    CreatedAt DATETIME2(3)     NOT NULL,
    INDEX CIX_Documents_CreatedAt CLUSTERED (CreatedAt)
);
```

## 4. FOREIGN KEY

A foreign key makes a column (or columns) in the **child** table reference a PRIMARY KEY or UNIQUE constraint in the **parent** table. Every non-NULL child value must exist in the parent.

```sql
-- Sample DB: Employees.DeptId references Departments.DeptId
INSERT INTO dbo.Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate)
VALUES (10, 'Vikram', 99, 1, 50000, '2025-01-01');
-- ERROR: The INSERT statement conflicted with the FOREIGN KEY constraint "FK__Employees__DeptI__...".
--        The conflict occurred in database "TechNotesDb", table "dbo.Departments", column 'DeptId'.

DELETE FROM dbo.Departments WHERE DeptId = 1;
-- ERROR: The DELETE statement conflicted with the REFERENCE constraint ...  (IT has 3 employees)

DELETE FROM dbo.Departments WHERE DeptId = 5;   -- works: Legal has no employees
-- (put it back: INSERT INTO dbo.Departments VALUES (5, 'Legal', 'Delhi');)
```

**NULLs are allowed** in an FK column (unless also NOT NULL) and are not checked. That is how Sahil (`DeptId` NULL) exists.

**Self-referencing FK:** `Employees.ManagerId REFERENCES Employees(EmpId)` builds the manager hierarchy.

### Referential actions: ON DELETE / ON UPDATE

What should happen to child rows when the parent key is deleted or changed?

| Action | Effect on child rows |
| --- | --- |
| `NO ACTION` (default) | Error; the parent change is rolled back if children exist |
| `CASCADE` | Delete child rows / update their FK value too |
| `SET NULL` | Set the child FK column to NULL (column must be nullable) |
| `SET DEFAULT` | Set the child FK column to its DEFAULT (default must exist in parent) |

`RESTRICT` (from other databases) does not exist in SQL Server; `NO ACTION` behaves like it.

```sql
-- Throwaway parent/child pair to try cascade options
CREATE TABLE dbo.Teams (
    TeamId INT NOT NULL CONSTRAINT PK_Teams PRIMARY KEY,
    Name   VARCHAR(30) NOT NULL
);
CREATE TABLE dbo.TeamMembers (
    MemberId INT NOT NULL CONSTRAINT PK_TeamMembers PRIMARY KEY,
    TeamId   INT NULL,
    EmpId    INT NOT NULL,
    CONSTRAINT FK_TeamMembers_Teams FOREIGN KEY (TeamId) REFERENCES dbo.Teams (TeamId)
        ON DELETE SET NULL
        ON UPDATE CASCADE
);

INSERT INTO dbo.Teams VALUES (1, 'Platform'), (2, 'Claims Squad');
INSERT INTO dbo.TeamMembers VALUES (1, 1, 2), (2, 1, 3), (3, 2, 6), (4, 2, 7);

UPDATE dbo.Teams SET TeamId = 20 WHERE TeamId = 2;   -- ON UPDATE CASCADE
DELETE FROM dbo.Teams WHERE TeamId = 1;              -- ON DELETE SET NULL

SELECT MemberId, TeamId, EmpId FROM dbo.TeamMembers ORDER BY MemberId;
-- 1  NULL  2    (Platform deleted -> NULL)
-- 2  NULL  3
-- 3  20    6    (key change cascaded)
-- 4  20    7

DROP TABLE dbo.TeamMembers, dbo.Teams;   -- child first
```

**Cascade cautions**

- `ON DELETE CASCADE` can silently delete large amounts of data several levels deep. Many teams prefer `NO ACTION` plus explicit deletes, or soft deletes (`IsDeleted` flag).
- SQL Server refuses **multiple cascade paths** or cycles: "Introducing FOREIGN KEY constraint ... may cause cycles or multiple cascade paths". This hits self-references (`ManagerId ON DELETE CASCADE` is not allowed) and diamond-shaped schemas. Use `NO ACTION` and handle it in code or a trigger.
- Cascades fire triggers on child tables.

**Index your foreign keys.** SQL Server does **not** create an index on FK columns automatically (only on the referenced PK). Without one, every parent delete/update scans the child table, and joins are slower.

```sql
CREATE INDEX IX_Employees_DeptId ON dbo.Employees (DeptId);
CREATE INDEX IX_Claims_PolicyId  ON dbo.Claims (PolicyId);
```

## 5. UNIQUE

A UNIQUE constraint guarantees no duplicate values in a column or column combination, for columns that are not the primary key (email, policy number, PAN number). It creates a unique **nonclustered** index by default.

```sql
-- Sample DB: Departments.Name and Policies.PolicyNo are UNIQUE
INSERT INTO dbo.Policies (PolicyId, PatientId, PolicyNo, SumInsured, StartDate, EndDate)
VALUES (5, 105, 'POL-1001', 100000, '2025-01-01', '2025-12-31');
-- ERROR: Violation of UNIQUE KEY constraint 'UQ__Policies__...'.
--        Cannot insert duplicate key in object 'dbo.Policies'. The duplicate key value is (POL-1001).

ALTER TABLE dbo.Employees ADD CONSTRAINT UQ_Employees_Email UNIQUE (Email);
-- succeeds: only Sahil has NULL, all other emails are distinct
```

**UNIQUE allows exactly one NULL** in SQL Server (it treats NULLs as equal for uniqueness, unlike the ANSI standard and PostgreSQL, which allow many).

```sql
INSERT INTO dbo.Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate, Email)
VALUES (10, 'Vikram', 1, 1, 50000, '2025-01-01', NULL);
-- ERROR: Violation of UNIQUE KEY constraint 'UQ_Employees_Email'. The duplicate key value is (<NULL>).

ALTER TABLE dbo.Employees DROP CONSTRAINT UQ_Employees_Email;
```

**Unique among non-NULL values only:** use a **filtered unique index** instead.

```sql
CREATE UNIQUE INDEX UX_Employees_Email
ON dbo.Employees (Email)
WHERE Email IS NOT NULL;            -- any number of NULLs, real emails still unique
```

## 6. CHECK

A CHECK constraint is a Boolean expression each row must not violate. It can reference any columns **of the same row**.

```sql
-- From the sample DB
--   Salary > 0
--   Gender IN ('M', 'F')
--   CK_Policies_Dates: EndDate > StartDate
--   Status IN ('Pending', 'Approved', 'Rejected', 'Settled')

UPDATE dbo.Claims SET Status = 'Closed' WHERE ClaimId = 1001;
-- ERROR: The UPDATE statement conflicted with the CHECK constraint "CK__Claims__Status__...".

-- Add a multi-column rule: approved amount cannot exceed the claimed amount
ALTER TABLE dbo.Claims ADD CONSTRAINT CK_Claims_Approved
    CHECK (ApprovedAmount IS NULL OR ApprovedAmount <= Amount);   -- all 7 rows pass
```

**CHECK passes when the expression is TRUE or UNKNOWN.** A NULL makes most comparisons UNKNOWN, so NULL slips through:

```sql
-- CHECK (ApprovedAmount <= Amount) would also accept ApprovedAmount = NULL,
-- because NULL <= 45000 is UNKNOWN, and only FALSE is rejected.
```

Limitations:

- No subqueries; cannot look at other rows or tables. A scalar UDF works but is slow and has concurrency holes; use a trigger or FK instead for cross-table rules.
- Column-level CHECK can only reference its own column; table-level CHECK can reference several.

## 7. DEFAULT

A DEFAULT supplies a value when an INSERT does not provide one for the column.

```sql
CREATE TABLE dbo.ClaimEvents (
    EventId   INT IDENTITY NOT NULL CONSTRAINT PK_ClaimEvents PRIMARY KEY,
    ClaimId   INT          NOT NULL,
    EventType VARCHAR(20)  NOT NULL CONSTRAINT DF_ClaimEvents_EventType DEFAULT ('Note'),
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_ClaimEvents_CreatedAt DEFAULT (SYSDATETIME()),
    CreatedBy SYSNAME      NOT NULL CONSTRAINT DF_ClaimEvents_CreatedBy DEFAULT (SUSER_SNAME())
);

INSERT INTO dbo.ClaimEvents (ClaimId) VALUES (1002);                         -- EventType = 'Note', CreatedAt = now
INSERT INTO dbo.ClaimEvents (ClaimId, EventType) VALUES (1002, DEFAULT);     -- explicit DEFAULT keyword
INSERT INTO dbo.ClaimEvents (ClaimId, EventType) VALUES (1002, NULL);
-- ERROR: column does not allow nulls. An explicit NULL does NOT trigger the default.
INSERT INTO dbo.ClaimEvents DEFAULT VALUES;
-- ERROR: ClaimId has no default and is NOT NULL
```

- The default is used only when the column is **omitted** (or `DEFAULT` is written); an explicit `NULL` is stored as NULL (or fails if NOT NULL).
- Defaults can be constants, functions (`GETDATE()`, `NEWID()`, `SUSER_SNAME()`) or `NEXT VALUE FOR` a sequence; not other columns or subqueries.
- To change a default, drop the constraint and add a new one.

## 8. Naming, Adding and Dropping Constraints

**Naming convention** (pick one and stick to it)

| Constraint | Pattern | Example |
| --- | --- | --- |
| Primary key | `PK_Table` | `PK_Claims` |
| Foreign key | `FK_Child_Parent` | `FK_Claims_Policies` |
| Unique | `UQ_Table_Column` | `UQ_Policies_PolicyNo` |
| Check | `CK_Table_Rule` | `CK_Policies_Dates` |
| Default | `DF_Table_Column` | `DF_ClaimEvents_CreatedAt` |

Unnamed constraints get random names (`PK__Claims__EF2DAA5E1A2B3C4D`) that differ between dev, test and prod, which breaks migration scripts that try to drop them.

**Inline vs table-level syntax**

```sql
CREATE TABLE dbo.Wards (
    WardId     INT NOT NULL CONSTRAINT PK_Wards PRIMARY KEY,            -- inline (column-level)
    HospitalId INT NOT NULL,
    Beds       SMALLINT NOT NULL CONSTRAINT CK_Wards_Beds CHECK (Beds BETWEEN 1 AND 200),
    WardCode   CHAR(4) NOT NULL,
    CONSTRAINT FK_Wards_Hospitals FOREIGN KEY (HospitalId)                -- table-level
        REFERENCES dbo.Hospitals (HospitalId),
    CONSTRAINT UQ_Wards_Hospital_Code UNIQUE (HospitalId, WardCode)      -- multi-column must be table-level
);
```

**Adding to an existing table**

```sql
ALTER TABLE dbo.Wards ADD CONSTRAINT DF_Wards_Beds DEFAULT (10) FOR Beds;     -- note: FOR column
ALTER TABLE dbo.Claims ADD CONSTRAINT CK_Claims_Amount CHECK (Amount > 0);
ALTER TABLE dbo.Claims ADD CONSTRAINT FK_Claims_Hospitals2
    FOREIGN KEY (HospitalId) REFERENCES dbo.Hospitals (HospitalId);
```

When adding a constraint, existing rows are checked (`WITH CHECK` is the default for new constraints) and the ALTER fails if any row violates it.

**Dropping**

```sql
ALTER TABLE dbo.Claims DROP CONSTRAINT CK_Claims_Amount;
ALTER TABLE dbo.Claims DROP CONSTRAINT IF EXISTS FK_Claims_Hospitals2;   -- 2016+
DROP TABLE dbo.Wards;
```

**Finding constraint names**

```sql
SELECT name, type_desc, OBJECT_NAME(parent_object_id) AS TableName
FROM sys.objects
WHERE type IN ('PK', 'F', 'UQ', 'C', 'D')
  AND OBJECT_NAME(parent_object_id) = 'Policies';
-- PK__Policies__...     PRIMARY_KEY_CONSTRAINT  Policies
-- FK__Policies__Patie__... FOREIGN_KEY_CONSTRAINT Policies
-- UQ__Policies__...     UNIQUE_CONSTRAINT       Policies
-- CK_Policies_Dates     CHECK_CONSTRAINT        Policies

EXEC sp_helpconstraint 'dbo.Policies';
```

## 9. Disabling Constraints: NOCHECK and Trusted Constraints

Only **FOREIGN KEY** and **CHECK** constraints can be disabled. PK and UNIQUE cannot (they are indexes; disable the index instead, which makes the table unreadable for a clustered one).

```sql
-- Disable (e.g. for a bulk load)
ALTER TABLE dbo.Claims NOCHECK CONSTRAINT CK_Claims_Approved;
ALTER TABLE dbo.Claims NOCHECK CONSTRAINT ALL;              -- every FK and CHECK on the table

-- Re-enable WITHOUT checking existing rows (constraint becomes UNTRUSTED)
ALTER TABLE dbo.Claims CHECK CONSTRAINT ALL;

-- Re-enable AND validate existing rows (constraint is TRUSTED again)
ALTER TABLE dbo.Claims WITH CHECK CHECK CONSTRAINT ALL;     -- yes, CHECK twice
```

**Trusted vs untrusted**

- A constraint is **trusted** when SQL Server has verified every existing row.
- After `NOCHECK` + plain `CHECK CONSTRAINT`, or when created `WITH NOCHECK`, it is **untrusted** (`is_not_trusted = 1`). New rows are checked, old rows might be invalid.
- The optimizer **ignores untrusted constraints**. A trusted FK lets it remove an unnecessary join (join elimination); a trusted CHECK lets it skip a partition or return no rows without reading data (e.g. `WHERE Gender = 'X'`).

```sql
-- Create a constraint without validating existing data (untrusted from the start)
ALTER TABLE dbo.Claims WITH NOCHECK ADD CONSTRAINT CK_Claims_Recent CHECK (ClaimDate >= '2025-01-01');
-- succeeds even though claims 1005 and 1006 are from 2024

SELECT name, is_disabled, is_not_trusted
FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID('dbo.Claims');
-- CK_Claims_Recent   0  1   (enabled but untrusted)
-- ...

ALTER TABLE dbo.Claims WITH CHECK CHECK CONSTRAINT CK_Claims_Recent;
-- ERROR: The ALTER TABLE statement conflicted with the CHECK constraint "CK_Claims_Recent" (2024 rows exist)

ALTER TABLE dbo.Claims DROP CONSTRAINT CK_Claims_Recent;
```

Find all untrusted constraints and fix them after any bulk load:

```sql
SELECT OBJECT_NAME(parent_object_id) AS TableName, name FROM sys.foreign_keys      WHERE is_not_trusted = 1
UNION ALL
SELECT OBJECT_NAME(parent_object_id),               name FROM sys.check_constraints WHERE is_not_trusted = 1;
```

## 10. Types of Keys

```mermaid
flowchart TD
    SK[Super keys: any column set that is unique] --> CK[Candidate keys: minimal super keys]
    CK --> PK[Primary key: the one chosen]
    CK --> AK[Alternate keys: the others, enforced with UNIQUE]
```

Using `Employees` (assume `Email` must be unique and non-null for this discussion):

| Key | Definition | Example |
| --- | --- | --- |
| **Super key** | Any set of columns that uniquely identifies a row (may have extra columns) | `{EmpId}`, `{EmpId, Name}`, `{Email, HireDate}` |
| **Candidate key** | A **minimal** super key: remove any column and it stops being unique | `{EmpId}`, `{Email}` |
| **Primary key** | The candidate key chosen as the main identifier | `EmpId` |
| **Alternate key** | A candidate key not chosen as primary; enforce with UNIQUE | `Email` |
| **Composite key** | A key made of two or more columns | `(EmpId, Skill)` in `EmployeeSkills` |
| **Natural key** | A key with business meaning that exists in the real world | `PolicyNo`, PAN, email |
| **Surrogate key** | An artificial, meaningless key generated by the system | `INT IDENTITY`, sequence, GUID |
| **Foreign key** | Column(s) referencing a candidate key in another (or the same) table | `Claims.PolicyId` |

`Name` alone is not a candidate key (two employees can share a name). `{EmpId, Name}` is a super key but not a candidate key because `EmpId` alone is already unique.

**Natural vs surrogate**

| | Natural key | Surrogate key |
| --- | --- | --- |
| Meaning | Business meaning | None |
| Stability | Can change (email, name) | Never changes |
| Size | Often wide strings | Small (4 or 8 bytes) |
| Joins / indexes | Slower, larger | Fast, compact |
| Duplicates prevention | Built in | Need an extra UNIQUE on the natural key |

Common practice: a **surrogate primary key** (`PolicyId INT IDENTITY`) plus a **UNIQUE constraint on the natural key** (`PolicyNo`), exactly as `Policies` does.

## 11. PRIMARY KEY vs UNIQUE

| | PRIMARY KEY | UNIQUE |
| --- | --- | --- |
| Per table | One | Many |
| NULLs | Not allowed | One NULL allowed (per column combination) |
| Default index | Clustered | Nonclustered |
| Can be referenced by FK | Yes | Yes |
| Purpose | Main row identity | Alternate keys / business uniqueness |
| Columns forced NOT NULL | Yes | No |

Both create a unique index and both can be composite. A unique **index** (`CREATE UNIQUE INDEX`) enforces the same rule as a UNIQUE **constraint** and can also be filtered or include columns; the constraint expresses intent and appears in metadata as a constraint.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- PK = unique + NOT NULL, one per table, clustered by default.
- FK values must exist in the parent PK/UNIQUE or be NULL. SQL Server does **not** index FK columns for you; add the index.
- Referential actions: NO ACTION (default), CASCADE, SET NULL, SET DEFAULT. Multiple cascade paths and self-referencing cascades are refused.
- UNIQUE allows only **one** NULL in SQL Server; use a filtered unique index for "unique when not null".
- CHECK rejects only FALSE; NULL (UNKNOWN) passes. No subqueries.
- DEFAULT applies only when the column is omitted or `DEFAULT` is written, never for an explicit NULL.
- Name every constraint (`PK_`, `FK_`, `UQ_`, `CK_`, `DF_`).
- Only FK and CHECK can be disabled. Re-enable with `WITH CHECK CHECK CONSTRAINT` to make them trusted again; the optimizer ignores untrusted constraints.
- Candidate keys are minimal super keys; the chosen one is the PK, the rest are alternate keys.
- Prefer a surrogate PK plus a UNIQUE constraint on the natural key.

**Cheat sheet**

```sql
CREATE TABLE dbo.T (
    Id       INT IDENTITY NOT NULL CONSTRAINT PK_T PRIMARY KEY,
    Code     VARCHAR(20)  NOT NULL CONSTRAINT UQ_T_Code UNIQUE,
    ParentId INT          NULL     CONSTRAINT FK_T_Parent REFERENCES dbo.Parent (Id)
                                   ON DELETE SET NULL ON UPDATE CASCADE,
    Qty      INT          NOT NULL CONSTRAINT CK_T_Qty CHECK (Qty > 0),
    Created  DATETIME2(0) NOT NULL CONSTRAINT DF_T_Created DEFAULT (SYSDATETIME()),
    CONSTRAINT UQ_T_Pair UNIQUE (Code, ParentId)
);

ALTER TABLE dbo.T ADD CONSTRAINT CK_T_Rule CHECK (...);
ALTER TABLE dbo.T ADD CONSTRAINT DF_T_Col DEFAULT (0) FOR Col;
ALTER TABLE dbo.T DROP CONSTRAINT IF EXISTS CK_T_Rule;

ALTER TABLE dbo.T NOCHECK CONSTRAINT ALL;              -- disable FK + CHECK
ALTER TABLE dbo.T WITH CHECK CHECK CONSTRAINT ALL;     -- enable + validate (trusted)

CREATE UNIQUE INDEX UX_T_Email ON dbo.T (Email) WHERE Email IS NOT NULL;   -- many NULLs
EXEC sp_helpconstraint 'dbo.T';
```

**Checklist**

- [ ] Create a table with named PK, FK, UNIQUE, CHECK and DEFAULT constraints
- [ ] Build a composite primary key and explain column order
- [ ] Demonstrate ON DELETE SET NULL and ON UPDATE CASCADE
- [ ] Explain the "multiple cascade paths" error
- [ ] Show that UNIQUE allows only one NULL, and fix it with a filtered index
- [ ] Show that a CHECK constraint lets NULL through
- [ ] Disable and re-enable constraints and check `is_not_trusted`
- [ ] Define super, candidate, primary, alternate, natural and surrogate keys with examples

**Interview questions (short answers)**

1. **Primary key vs unique key?** PK: one per table, no NULLs, clustered by default. UNIQUE: many per table, allows one NULL, nonclustered by default.
2. **Can a table have no primary key?** Yes (a heap or a table with only other indexes), but it is bad practice.
3. **Is a primary key always clustered?** Clustered by default, but it can be declared NONCLUSTERED, and the clustered index can be on another column.
4. **Does a foreign key create an index?** No. You should create one on the FK columns yourself.
5. **Can a foreign key reference a UNIQUE column?** Yes, any PRIMARY KEY or UNIQUE constraint (or unique index).
6. **Can an FK column be NULL?** Yes; NULL values are not checked against the parent.
7. **What are the ON DELETE options?** NO ACTION (default), CASCADE, SET NULL, SET DEFAULT.
8. **How many NULLs can a UNIQUE column hold?** One in SQL Server; use a filtered unique index to allow many.
9. **Does a CHECK constraint reject NULL?** No; CHECK fails only when the expression is FALSE, and NULL makes it UNKNOWN.
10. **Does a DEFAULT apply when you insert NULL explicitly?** No; it applies only when the column is omitted or the DEFAULT keyword is used.
11. **What is an untrusted constraint?** An FK or CHECK enabled without validating existing rows; the optimizer cannot rely on it.
12. **How do you make a constraint trusted again?** `ALTER TABLE T WITH CHECK CHECK CONSTRAINT name;`
13. **Candidate key vs super key?** A super key is any unique column set; a candidate key is a minimal super key with no redundant columns.
14. **What is an alternate key?** A candidate key that was not chosen as primary key, usually enforced with UNIQUE.
15. **Surrogate vs natural key?** A natural key has business meaning (PolicyNo); a surrogate is a system-generated meaningless value (IDENTITY). Common design: surrogate PK plus UNIQUE on the natural key.
