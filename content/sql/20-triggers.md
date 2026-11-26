# Triggers

Code that runs automatically when data or schema changes: AFTER and INSTEAD OF DML triggers, the `inserted` and `deleted` tables, writing set-based triggers that handle multi-row statements, an audit trail for claim status changes, `UPDATE()` and `COLUMNS_UPDATED()`, INSTEAD OF triggers on views, preventing deletes, nested and recursive triggers, DDL and logon triggers, managing triggers, and when not to use them.

All examples use the **Sample Database** (TechNotesDb). Several examples change data; rerun the seed script afterwards to get back to the original values.

## 1. What a Trigger Is

A trigger is a special stored procedure attached to a table, view, database or server that **fires automatically** in response to an event. You never call it directly.

| Kind | Fires on | Attached to |
| --- | --- | --- |
| DML trigger, `AFTER` (`FOR`) | `INSERT`, `UPDATE`, `DELETE` after the change is made (and constraints pass) | Table |
| DML trigger, `INSTEAD OF` | `INSERT`, `UPDATE`, `DELETE` **in place of** the change | Table or view |
| DDL trigger | `CREATE`, `ALTER`, `DROP`, `GRANT`... | Database or server |
| Logon trigger | A user logging in | Server |

**Key facts about DML triggers**

- They fire **once per statement**, not once per row. An `UPDATE` touching 500 rows fires the trigger once; an `UPDATE` touching 0 rows **still fires it** once.
- They run **inside the same transaction** as the statement that fired them. If the trigger fails or rolls back, the original change is undone too.
- `AFTER` triggers fire only after constraints (CHECK, FK, UNIQUE) have passed. If a constraint fails, the trigger never runs.
- `FOR` is a synonym for `AFTER`.
- A table can have many `AFTER` triggers per action, but only **one `INSTEAD OF` trigger** per action.
- `TRUNCATE TABLE` does **not** fire DELETE triggers. `BULK INSERT` and `bcp` skip triggers unless you specify `FIRE_TRIGGERS`.

```sql
CREATE TRIGGER dbo.trg_Claims_Hello
ON dbo.Claims
AFTER INSERT, UPDATE, DELETE
AS
BEGIN
    SET NOCOUNT ON;
    PRINT 'Claims changed';
END;
GO

UPDATE dbo.Claims SET Amount = Amount WHERE ClaimId = 9999;   -- 0 rows
-- Claims changed            <- fired anyway

DROP TRIGGER dbo.trg_Claims_Hello;
```

## 2. The inserted and deleted Pseudo-Tables

Inside a DML trigger, SQL Server provides two read-only virtual tables with the same columns as the target table:

| Statement | `inserted` contains | `deleted` contains |
| --- | --- | --- |
| `INSERT` | The new rows | Empty |
| `DELETE` | Empty | The removed rows |
| `UPDATE` | Rows **after** the change | Rows **before** the change |

An `UPDATE` is treated as "delete old version, insert new version", so you compare `deleted` (old) with `inserted` (new) by joining on the primary key.

```sql
-- Inside an AFTER UPDATE trigger on Claims:
SELECT d.ClaimId, d.Status AS OldStatus, i.Status AS NewStatus
FROM inserted i
JOIN deleted  d ON d.ClaimId = i.ClaimId;
```

Detecting the action in a combined trigger:

```sql
DECLARE @Action CHAR(1) =
    CASE WHEN EXISTS (SELECT 1 FROM inserted) AND EXISTS (SELECT 1 FROM deleted) THEN 'U'
         WHEN EXISTS (SELECT 1 FROM inserted) THEN 'I'
         WHEN EXISTS (SELECT 1 FROM deleted)  THEN 'D'
         ELSE 'N' END;   -- N = statement affected no rows
```

These tables exist only inside triggers (and the similar `inserted`/`deleted` prefixes of the `OUTPUT` clause). Since SQL Server 2005 they are built from the row version store in tempdb, so large multi-row changes inside triggers add tempdb load.

## 3. The Classic Mistake: Assuming One Row

The most common trigger bug is writing it as if exactly one row changed.

```sql
-- WRONG: works in testing (one row at a time), loses data in production
CREATE OR ALTER TRIGGER dbo.trg_Claims_StatusAudit
ON dbo.Claims
AFTER UPDATE
AS
BEGIN
    DECLARE @ClaimId INT, @OldStatus VARCHAR(10), @NewStatus VARCHAR(10);

    SELECT @ClaimId = i.ClaimId, @OldStatus = d.Status, @NewStatus = i.Status
    FROM inserted i JOIN deleted d ON d.ClaimId = i.ClaimId;   -- keeps only ONE row's values

    INSERT INTO dbo.ClaimStatusAudit (ClaimId, OldStatus, NewStatus)
    VALUES (@ClaimId, @OldStatus, @NewStatus);                   -- always exactly one audit row
END;
```

If one `UPDATE` changes two pending claims, the variables end up holding the values from whichever row was read last, and only **one** audit row is written. If the statement changes zero rows, a row of NULLs is written (or the insert fails on a NOT NULL column).

**Rules for correct triggers**

- Treat `inserted` and `deleted` as **tables** with 0, 1 or many rows.
- Use set-based `INSERT ... SELECT`, `UPDATE ... FROM` and `EXISTS`, never scalar variables for row data.
- Exit early when nothing changed: `IF NOT EXISTS (SELECT 1 FROM inserted) RETURN;`
- Do not use cursors over `inserted`.

## 4. Audit Trail for Claim Status Changes (Set-Based)

**Audit table** (an extra table just for this example):

```sql
CREATE TABLE dbo.ClaimStatusAudit (
    AuditId           INT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    ClaimId           INT           NOT NULL,
    OldStatus         VARCHAR(10)   NULL,
    NewStatus         VARCHAR(10)   NULL,
    OldApprovedAmount DECIMAL(12,2) NULL,
    NewApprovedAmount DECIMAL(12,2) NULL,
    ChangedBy         SYSNAME       NOT NULL DEFAULT (SUSER_SNAME()),
    ChangedAt         DATETIME2(0)  NOT NULL DEFAULT (SYSDATETIME())
);
```

**Correct trigger**

```sql
CREATE OR ALTER TRIGGER dbo.trg_Claims_StatusAudit
ON dbo.Claims
AFTER UPDATE
AS
BEGIN
    SET NOCOUNT ON;

    IF NOT EXISTS (SELECT 1 FROM inserted) RETURN;      -- statement changed no rows
    IF NOT UPDATE(Status) RETURN;                        -- Status not in the SET list

    INSERT INTO dbo.ClaimStatusAudit
        (ClaimId, OldStatus, NewStatus, OldApprovedAmount, NewApprovedAmount)
    SELECT i.ClaimId, d.Status, i.Status, d.ApprovedAmount, i.ApprovedAmount
    FROM inserted i
    JOIN deleted  d ON d.ClaimId = i.ClaimId
    WHERE i.Status <> d.Status;                          -- only real changes (Status is NOT NULL)
END;
GO
```

**Test with a multi-row update**

```sql
UPDATE dbo.Claims
SET Status = 'Approved', ApprovedAmount = Amount
WHERE Status = 'Pending';
-- (2 rows affected)

SELECT ClaimId, OldStatus, NewStatus, OldApprovedAmount, NewApprovedAmount
FROM dbo.ClaimStatusAudit
ORDER BY ClaimId;
-- ClaimId  OldStatus  NewStatus  OldApprovedAmount  NewApprovedAmount
-- 1002     Pending    Approved   NULL               120000.00
-- 1007     Pending    Approved   NULL                15000.00
```

Both rows are audited. A status-neutral update writes nothing:

```sql
UPDATE dbo.Claims SET Status = 'Settled' WHERE ClaimId = 1005;   -- already Settled
-- trigger fires, UPDATE(Status) is true, but i.Status = d.Status -> no audit row
```

If the column could be NULL, compare with a NULL-safe test: `WHERE i.Col <> d.Col OR (i.Col IS NULL AND d.Col IS NOT NULL) OR (i.Col IS NOT NULL AND d.Col IS NULL)`, or `WHERE EXISTS (SELECT i.Col EXCEPT SELECT d.Col)`. SQL Server 2022 adds `IS DISTINCT FROM`.

**Watch out for `@@IDENTITY`:** the trigger inserts into `ClaimStatusAudit`, which has an IDENTITY column. After an insert into a table with such a trigger, `@@IDENTITY` returns the audit table's identity, not yours. Always use `SCOPE_IDENTITY()` or the `OUTPUT` clause.

## 5. UPDATE() and COLUMNS_UPDATED()

**`UPDATE(column)`** returns true if the column appears in the `SET` list of the `UPDATE` (or in an `INSERT`), **even if the value did not actually change**. It is a cheap first filter; compare `inserted` with `deleted` to know whether values really changed.

```sql
IF UPDATE(Status) OR UPDATE(ApprovedAmount)
BEGIN
    -- at least one of these columns was assigned
END;
```

**`COLUMNS_UPDATED()`** returns a `VARBINARY` bitmask, one bit per column by `column_id`. In Claims, `ApprovedAmount` is column 6 (bit value 32) and `Status` is column 7 (bit value 64):

```sql
-- ClaimId=1, PolicyId=2, HospitalId=3, ClaimDate=4, Amount=5, ApprovedAmount=6, Status=7
IF (COLUMNS_UPDATED() & 96) > 0          -- 32 + 64: ApprovedAmount or Status
    PRINT 'Decision columns touched';
IF (COLUMNS_UPDATED() & 96) = 96
    PRINT 'Both decision columns touched';
```

The bitmask approach works only for the first 8 columns with simple `&` and breaks silently if columns are reordered or dropped. Prefer `UPDATE()` in readable code.

## 6. INSTEAD OF Triggers (Including on a View)

An `INSTEAD OF` trigger **replaces** the statement: the original insert/update/delete does not happen unless the trigger does it itself. Main uses:

- Making **multi-table views** insertable or updatable.
- Validating or transforming data before it is written.
- Soft deletes (set `IsDeleted = 1` instead of deleting).

**View joining three tables**

```sql
CREATE OR ALTER VIEW dbo.vw_ClaimDetails
AS
SELECT c.ClaimId, p.PolicyNo, h.Name AS Hospital, c.ClaimDate, c.Amount, c.Status
FROM dbo.Claims c
JOIN dbo.Policies  p ON p.PolicyId   = c.PolicyId
JOIN dbo.Hospitals h ON h.HospitalId = c.HospitalId;
GO
```

Inserting through it fails, because the row would affect several base tables and the view has no `PolicyId`/`HospitalId`:

```sql
INSERT INTO dbo.vw_ClaimDetails (ClaimId, PolicyNo, Hospital, ClaimDate, Amount, Status)
VALUES (1008, 'POL-1004', 'Sunrise', '2025-12-15', 20000, 'Pending');
-- Error 4405: View or function 'dbo.vw_ClaimDetails' is not updatable
--             because the modification affects multiple base tables.
```

**INSTEAD OF INSERT translates business keys to IDs**

```sql
CREATE OR ALTER TRIGGER dbo.trg_vw_ClaimDetails_Insert
ON dbo.vw_ClaimDetails
INSTEAD OF INSERT
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM inserted i
               WHERE NOT EXISTS (SELECT 1 FROM dbo.Policies  p WHERE p.PolicyNo = i.PolicyNo)
                  OR NOT EXISTS (SELECT 1 FROM dbo.Hospitals h WHERE h.Name     = i.Hospital))
        THROW 50030, 'Unknown policy number or hospital name.', 1;

    INSERT INTO dbo.Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status)
    SELECT i.ClaimId, p.PolicyId, h.HospitalId, i.ClaimDate, i.Amount, NULL, i.Status
    FROM inserted i
    JOIN dbo.Policies  p ON p.PolicyNo = i.PolicyNo
    JOIN dbo.Hospitals h ON h.Name     = i.Hospital;
END;
GO

INSERT INTO dbo.vw_ClaimDetails (ClaimId, PolicyNo, Hospital, ClaimDate, Amount, Status)
VALUES (1008, 'POL-1004', 'Sunrise', '2025-12-15', 20000, 'Pending');

SELECT * FROM dbo.vw_ClaimDetails WHERE ClaimId = 1008;
-- ClaimId  PolicyNo  Hospital  ClaimDate   Amount  Status
-- 1008     POL-1004  Sunrise   2025-12-15  20000   Pending
```

Inside an INSTEAD OF trigger on a view, `inserted` has the **view's** columns. The trigger is also set-based: a multi-row insert into the view works the same way.

## 7. Preventing Deletes

**Option A: AFTER DELETE with a rule.** Settled claims must never be deleted:

```sql
CREATE OR ALTER TRIGGER dbo.trg_Claims_NoDeleteSettled
ON dbo.Claims
AFTER DELETE
AS
BEGIN
    SET NOCOUNT ON;

    IF EXISTS (SELECT 1 FROM deleted WHERE Status = 'Settled')
        THROW 50040, 'Settled claims cannot be deleted.', 1;
        -- XACT_ABORT is ON by default inside triggers, so the whole
        -- statement (and its transaction) is rolled back
END;
GO

DELETE FROM dbo.Claims WHERE PolicyId = 3;      -- 1005 and 1006 are Settled
-- Msg 50040 ... Settled claims cannot be deleted.
SELECT COUNT(*) FROM dbo.Claims WHERE PolicyId = 3;   -- 2 (nothing deleted)

DELETE FROM dbo.Claims WHERE ClaimId = 1004;    -- Rejected: allowed
-- (1 row affected)
```

**Option B: INSTEAD OF DELETE** to block all deletes (or convert them to a soft delete):

```sql
CREATE OR ALTER TRIGGER dbo.trg_Hospitals_NoDelete
ON dbo.Hospitals
INSTEAD OF DELETE
AS
BEGIN
    SET NOCOUNT ON;
    IF EXISTS (SELECT 1 FROM deleted)
        THROW 50041, 'Hospitals cannot be deleted. Mark them inactive instead.', 1;
END;
GO
```

Compare with permissions: `DENY DELETE ON dbo.Hospitals TO AppRole;` is simpler when the rule is "this role may never delete". Triggers are for conditional, data-dependent rules, and they also stop owners and admins (unless disabled).

## 8. Nested and Recursive Triggers

**Nested triggers:** trigger A on Claims updates Policies, which fires trigger B on Policies, and so on.

- Controlled by the server option `nested triggers` (default **ON**).
- Maximum depth is **32** levels; going deeper fails and rolls back the whole chain.

```sql
EXEC sp_configure 'nested triggers', 0;   -- turn off (server-wide; rarely needed)
RECONFIGURE;
```

**Recursive triggers:**

- **Direct recursion:** a trigger on Claims updates Claims and fires itself again. Allowed only when the database option `RECURSIVE_TRIGGERS` is ON (default **OFF**).
- **Indirect recursion:** Claims trigger updates Policies, whose trigger updates Claims. Controlled by `nested triggers`, not by `RECURSIVE_TRIGGERS`.

```sql
ALTER DATABASE TechNotesDb SET RECURSIVE_TRIGGERS OFF;   -- the default

-- Inside a trigger, guard against re-entry
IF TRIGGER_NESTLEVEL(@@PROCID) > 1 RETURN;               -- this trigger is already running higher up
```

`TRIGGER_NESTLEVEL()` with no argument returns the total nesting depth of all triggers; with an object ID it counts only that trigger.

Long trigger chains are hard to debug and slow down every write. Keep triggers flat.

## 9. DDL Triggers and Logon Triggers

**DDL triggers** fire on schema events (`CREATE_TABLE`, `ALTER_TABLE`, `DROP_TABLE`, `DDL_DATABASE_LEVEL_EVENTS`...) at **database** or **server** scope. They are always `AFTER` (`FOR`) triggers; there is no `INSTEAD OF` for DDL, but they can roll back. `EVENTDATA()` returns XML describing the event.

**Prevent dropping or altering tables in the database**

```sql
CREATE OR ALTER TRIGGER trg_PreventDropTable
ON DATABASE
FOR DROP_TABLE, ALTER_TABLE
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @e XML = EVENTDATA();
    DECLARE @msg NVARCHAR(400) =
        N'Blocked ' + @e.value('(/EVENT_INSTANCE/EventType)[1]',  'NVARCHAR(100)')
      + N' on '     + @e.value('(/EVENT_INSTANCE/ObjectName)[1]', 'NVARCHAR(128)')
      + N' by '     + @e.value('(/EVENT_INSTANCE/LoginName)[1]',  'NVARCHAR(128)');

    PRINT @msg;
    ROLLBACK;
END;
GO

DROP TABLE dbo.ClaimStatusAudit;
-- Blocked DROP_TABLE on ClaimStatusAudit by <your login>
-- Msg 3609: The transaction ended in the trigger. The batch has been aborted.

-- Manage it (note ON DATABASE)
DISABLE TRIGGER trg_PreventDropTable ON DATABASE;
ENABLE  TRIGGER trg_PreventDropTable ON DATABASE;
DROP    TRIGGER trg_PreventDropTable ON DATABASE;
```

Typical uses: blocking accidental drops in production, logging all schema changes to an audit table (store the full `EVENTDATA()` XML), enforcing naming conventions.

Server-scoped DDL triggers use `ON ALL SERVER` (e.g. `FOR CREATE_DATABASE`) and are listed in `sys.server_triggers`; database ones are in `sys.triggers` with `parent_class_desc = 'DATABASE'`.

**Logon triggers (brief)** fire after authentication, before the session is established. Use them to restrict logins by time, host or number of sessions:

```sql
CREATE TRIGGER trg_LimitReportSessions
ON ALL SERVER
FOR LOGON
AS
BEGIN
    IF ORIGINAL_LOGIN() = 'report_user'
       AND (SELECT COUNT(*) FROM sys.dm_exec_sessions
            WHERE is_user_process = 1 AND original_login_name = 'report_user') > 3
        ROLLBACK;        -- refuses the login
END;
```

Be careful: a buggy logon trigger can lock **everyone** out. The fix is to connect with the **Dedicated Admin Connection** (DAC, `ADMIN:servername`), which does not fire logon triggers, and drop or disable it.

## 10. Managing Triggers: Enable, Disable, Order, Inspect

```sql
-- Disable / enable one trigger, or all on a table
DISABLE TRIGGER dbo.trg_Claims_StatusAudit ON dbo.Claims;
ENABLE  TRIGGER dbo.trg_Claims_StatusAudit ON dbo.Claims;
ALTER TABLE dbo.Claims DISABLE TRIGGER ALL;
ALTER TABLE dbo.Claims ENABLE  TRIGGER ALL;

-- List triggers on a table
SELECT t.name, t.is_disabled, t.is_instead_of_trigger, te.type_desc AS EventType
FROM sys.triggers t
JOIN sys.trigger_events te ON te.object_id = t.object_id
WHERE t.parent_id = OBJECT_ID('dbo.Claims');
-- trg_Claims_StatusAudit      0  0  UPDATE
-- trg_Claims_NoDeleteSettled  0  0  DELETE

-- Definition
EXEC sp_helptext 'dbo.trg_Claims_StatusAudit';
EXEC sp_helptrigger 'dbo.Claims';
```

**Firing order.** With several `AFTER` triggers for the same action, the order is undefined except that you can mark one as **First** and one as **Last**:

```sql
EXEC sp_settriggerorder
     @triggername = 'dbo.trg_Claims_StatusAudit',
     @order       = 'First',          -- 'First' | 'Last' | 'None'
     @stmttype    = 'UPDATE';
```

- Only for `AFTER` triggers (INSTEAD OF is one per action anyway).
- `ALTER TRIGGER` resets the order to None; set it again after changing the trigger.

Disabling triggers is common during bulk data loads, but remember the business rules they enforce are switched off too. Disabling is a DDL change and needs `ALTER` permission on the table.

## 11. When Not to Use Triggers

Triggers are **hidden logic**: a developer running a simple `UPDATE` does not see that it also writes audit rows, updates another table or throws errors. They make writes slower and debugging harder.

| Requirement | Better option |
| --- | --- |
| Value must be in a list / range | `CHECK` constraint |
| Row must reference a valid parent | `FOREIGN KEY` (with `ON DELETE CASCADE` if needed) |
| Default value on insert | `DEFAULT` constraint |
| Uniqueness | `UNIQUE` constraint / unique index |
| Derived value | Computed column |
| Return or log changed rows from one statement | `OUTPUT` clause (`OUTPUT inserted.*, deleted.* INTO ...`) |
| Full history of every row version | **System-versioned temporal tables** (SQL Server 2016+) |
| Know which rows changed, for sync/ETL | **Change Tracking** or **Change Data Capture (CDC)** |
| Security / compliance audit of who did what | **SQL Server Audit** |
| Multi-step business operations | Stored procedure |

**Good uses of triggers:** auditing when temporal tables or CDC are not an option, cross-table or conditional rules that constraints cannot express, INSTEAD OF triggers for updatable views, and DDL safety nets.

**If you do write one**

- Keep it short, set-based and fast; it holds the caller's locks for its whole run.
- Start with `SET NOCOUNT ON` and an early `RETURN` when no rows changed.
- Never return result sets from a trigger (`disallow results from triggers` server option exists to block it).
- Avoid calling external systems, sending email or long work inside a trigger.
- Note: a table with an enabled trigger cannot be the target of an `OUTPUT` clause without `INTO` (error 334).

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DML triggers fire once per statement, even for 0 rows; always handle 0, 1 and many rows.
- `inserted` = new rows, `deleted` = old rows; an UPDATE fills both.
- AFTER triggers run after constraints pass, inside the same transaction; THROW or ROLLBACK undoes the statement.
- INSTEAD OF triggers replace the action; one per action per table/view; they make multi-table views writable.
- `UPDATE(col)` means "column was in the SET list", not "value changed".
- `TRUNCATE` does not fire DELETE triggers; bulk loads skip triggers unless FIRE_TRIGGERS.
- `RECURSIVE_TRIGGERS` (db, default OFF) controls direct recursion; `nested triggers` (server, default ON) allows up to 32 levels.
- DDL triggers use `ON DATABASE` / `ON ALL SERVER` and `EVENTDATA()`.
- Use `SCOPE_IDENTITY()`, not `@@IDENTITY`, on tables with triggers.
- Prefer constraints, OUTPUT, temporal tables, CDC or Audit where they fit.

**Cheat sheet**

```sql
CREATE OR ALTER TRIGGER dbo.trg_Table_Action
ON dbo.TableName
AFTER INSERT, UPDATE, DELETE          -- or INSTEAD OF ...
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM inserted) AND NOT EXISTS (SELECT 1 FROM deleted) RETURN;

    INSERT INTO dbo.AuditTable (Id, OldVal, NewVal)
    SELECT i.Id, d.Col, i.Col
    FROM inserted i JOIN deleted d ON d.Id = i.Id
    WHERE i.Col <> d.Col;
END;
GO

-- DDL trigger
CREATE TRIGGER trg_Ddl ON DATABASE FOR DROP_TABLE AS BEGIN ROLLBACK; END;

-- Manage
DISABLE TRIGGER dbo.trg_Table_Action ON dbo.TableName;
ENABLE  TRIGGER dbo.trg_Table_Action ON dbo.TableName;
ALTER TABLE dbo.TableName DISABLE TRIGGER ALL;
DISABLE TRIGGER trg_Ddl ON DATABASE;
EXEC sp_settriggerorder 'dbo.trg_Table_Action', 'First', 'UPDATE';
DROP TRIGGER IF EXISTS dbo.trg_Table_Action;
DROP TRIGGER trg_Ddl ON DATABASE;
SELECT * FROM sys.triggers WHERE parent_id = OBJECT_ID('dbo.TableName');
```

**Checklist**

- [ ] Explain AFTER vs INSTEAD OF and when each fires
- [ ] State what `inserted` and `deleted` contain for INSERT, UPDATE, DELETE
- [ ] Spot the single-row bug and rewrite the trigger set-based
- [ ] Build the claim status audit trigger and test it with a multi-row UPDATE
- [ ] Use UPDATE() and explain why it is not "value changed"
- [ ] Make a multi-table view insertable with an INSTEAD OF trigger
- [ ] Block deletes of settled claims
- [ ] Write a DDL trigger that blocks DROP TABLE and disable it again
- [ ] Explain nested vs recursive triggers and their settings
- [ ] Name alternatives to triggers for auditing and change tracking

**Interview questions (short answers)**

1. **What is a trigger?** A special procedure that runs automatically when a DML, DDL or logon event occurs.
2. **AFTER vs INSTEAD OF trigger?** AFTER runs once the change has been made and constraints passed; INSTEAD OF runs in place of the change and must perform it itself if wanted.
3. **What are the inserted and deleted tables?** Virtual tables holding new and old row versions for the statement that fired the trigger.
4. **How many times does a trigger fire for an UPDATE of 100 rows?** Once; it must process all 100 rows set-based.
5. **Does a trigger fire if no rows are affected?** Yes, once, with empty inserted/deleted tables.
6. **Can a view have a trigger?** Yes, INSTEAD OF triggers only, commonly to make multi-table views updatable.
7. **Does TRUNCATE fire a DELETE trigger?** No.
8. **What does UPDATE(column) tell you?** That the column was assigned in the statement, not that its value changed.
9. **How do you roll back from a trigger?** THROW an error or ROLLBACK; both undo the triggering statement because the trigger runs in its transaction.
10. **Nested vs recursive triggers?** Nested: a trigger's action fires another trigger (server option, max 32). Recursive: a trigger fires itself, directly (RECURSIVE_TRIGGERS) or indirectly.
11. **How do you control trigger order?** sp_settriggerorder sets one First and one Last AFTER trigger per action; others run in undefined order.
12. **What is a DDL trigger used for?** Auditing or preventing schema changes, e.g. blocking DROP TABLE in production.
13. **Why prefer SCOPE_IDENTITY() over @@IDENTITY?** @@IDENTITY can return an identity generated by a trigger's insert into another table.
14. **Why can triggers be a bad idea?** Hidden logic, slower writes, longer locks, harder debugging, and surprises like the single-row bug.
15. **What can replace a trigger for history tracking?** System-versioned temporal tables (2016+), CDC or Change Tracking, or the OUTPUT clause.
