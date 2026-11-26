# Isolation Levels, Locking & Deadlocks

What happens when two sessions touch the same rows at the same time: the classic concurrency problems, the six isolation levels SQL Server offers, how locks work (types, granularity, escalation), blocking vs deadlocks, and how to find and prevent them.

All examples use the `TechNotesDb` tables from the **Sample Database** page. "Session A" and "Session B" mean two separate query windows (two connections) in SSMS. Run the steps in the numbered order shown.

## 1. Why Isolation Matters

Isolation is the "I" in ACID. Perfect isolation would make every transaction behave as if it ran alone, but that means lots of waiting. Isolation levels let you trade **correctness** for **concurrency**:

- **Lower isolation:** fewer locks, less waiting, but you may read data that is wrong or changing.
- **Higher isolation:** more locks held for longer (or more row versions), more blocking and deadlocks, but consistent reads.

SQL Server implements isolation in two ways:

| Approach | Used by | Idea |
| --- | --- | --- |
| **Pessimistic (locking)** | READ UNCOMMITTED, READ COMMITTED, REPEATABLE READ, SERIALIZABLE | Readers take shared locks; writers take exclusive locks; conflicting requests wait |
| **Optimistic (row versioning)** | SNAPSHOT, READ COMMITTED SNAPSHOT (RCSI) | Writers keep old row versions; readers read a version and don't block writers |

## 2. The Concurrency Problems

### Dirty read

Reading data another transaction has changed but **not committed**. If that transaction rolls back, you used a value that never existed.

```sql
-- Session A
BEGIN TRAN;                                                        -- (1)
UPDATE Employees SET Salary = 120000 WHERE EmpId = 2;              -- (1) Rohit, not committed

-- Session B
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;                  -- (2)
SELECT Salary FROM Employees WHERE EmpId = 2;                      -- (2) 120000  <- dirty

-- Session A
ROLLBACK;                                                          -- (3) Rohit is 90000 again
-- Session B reported a salary that never existed.
```

Under the default READ COMMITTED, step (2) would **wait** until A commits or rolls back, then return 90000.

### Non-repeatable read

Reading the same row twice in one transaction and getting **different values**, because another transaction updated and committed it in between.

```sql
-- Session B
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;                    -- (1)
BEGIN TRAN;
SELECT Salary FROM Employees WHERE EmpId = 2;                      -- (1) 90000

-- Session A (autocommit)
UPDATE Employees SET Salary = 95000 WHERE EmpId = 2;               -- (2) not blocked: B's S lock was released

-- Session B
SELECT Salary FROM Employees WHERE EmpId = 2;                      -- (3) 95000  <- changed
COMMIT;
```

### Phantom read

Running the same **range** query twice and getting **new rows** (phantoms), because another transaction inserted rows that match the filter.

```sql
-- Session B
SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;                   -- (1)
BEGIN TRAN;
SELECT COUNT(*) FROM Employees WHERE DeptId = 1;                   -- (1) 3 (Anita, Rohit, Amit)

-- Session A
INSERT INTO Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate, Email)
VALUES (10, 'Vikram', 1, 2, 70000, '2025-01-06', 'vikram@example.com');   -- (2) succeeds

-- Session B
SELECT COUNT(*) FROM Employees WHERE DeptId = 1;                   -- (3) 4  <- phantom row
COMMIT;

-- Clean up
DELETE FROM Employees WHERE EmpId = 10;
```

REPEATABLE READ locks the rows it **read**, so they can't change, but it doesn't lock the **gaps** where new rows could be inserted. SERIALIZABLE does.

### Lost update

Two transactions read the same value, both compute a new value from it, and both write. The second write silently overwrites the first.

```sql
-- Both sessions run this "read, then update in app code" pattern for Kabir (55000)

-- Session A
DECLARE @s DECIMAL(10,2) = (SELECT Salary FROM Employees WHERE EmpId = 6);  -- (1) 55000
-- Session B
DECLARE @s DECIMAL(10,2) = (SELECT Salary FROM Employees WHERE EmpId = 6);  -- (2) 55000

-- Session A: +5000 raise
UPDATE Employees SET Salary = @s + 5000 WHERE EmpId = 6;                    -- (3) 60000
-- Session B: +3000 raise
UPDATE Employees SET Salary = @s + 3000 WHERE EmpId = 6;                    -- (4) 58000

-- Final: 58000. Session A's raise is lost (should have been 63000).
-- Reset: UPDATE Employees SET Salary = 55000 WHERE EmpId = 6;
```

**Fixes for lost updates**

```sql
-- 1. Do the arithmetic in one atomic statement (best when possible)
UPDATE Employees SET Salary = Salary + 5000 WHERE EmpId = 6;

-- 2. Pessimistic: lock the row for update when you read it
BEGIN TRAN;
SELECT Salary FROM Employees WITH (UPDLOCK, HOLDLOCK) WHERE EmpId = 6;    -- other readers-for-update wait
UPDATE Employees SET Salary = Salary + 5000 WHERE EmpId = 6;
COMMIT;

-- 3. Optimistic: check the value (or a rowversion column) hasn't changed
UPDATE Employees SET Salary = 60000
WHERE  EmpId = 6 AND Salary = 55000;          -- 0 rows affected => someone else changed it; reload and retry
```

The `rowversion` column approach (option 3 with a version column) is what EF Core concurrency tokens use.

### Summary

| Problem | What goes wrong |
| --- | --- |
| Dirty read | You read uncommitted data that may be rolled back |
| Non-repeatable read | Re-reading a row gives a different value |
| Phantom read | Re-running a range query returns extra (or missing) rows |
| Lost update | Two read-modify-write cycles overlap; one write is overwritten |

## 3. The Isolation Levels

Set the level per session (it stays until changed or the connection is reset):

```sql
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;   -- the default
DBCC USEROPTIONS;                                 -- shows the current "isolation level"
```

### READ UNCOMMITTED

- Readers take **no shared locks** and ignore other sessions' exclusive locks.
- Allows dirty reads. Same as the `NOLOCK` hint on every table.
- Writers still take exclusive locks (you can't dirty-write).

### READ COMMITTED (default)

- Readers take a **shared (S) lock** on each row/page as they read it and **release it right after** reading (not at the end of the transaction).
- Prevents dirty reads only.
- Readers wait for writers, and writers wait for readers.

### REPEATABLE READ

- Shared locks on rows **read** are held **until the transaction ends**.
- Prevents dirty and non-repeatable reads; phantoms still possible.
- More blocking; read-then-update patterns tend to **deadlock** (both hold S, both want X).

### SERIALIZABLE

- Like REPEATABLE READ plus **key-range locks** that cover the gaps in the range you read, so no one can insert a matching row.
- Prevents all the read anomalies. Most blocking, most deadlocks.
- Range locks need an index on the filtered column; without one SQL Server may lock the whole table.
- The `HOLDLOCK` hint means SERIALIZABLE for that table.

### SNAPSHOT

- Uses row versioning. Every read sees the data **as it was when the transaction first read data**, for the whole transaction.
- Readers don't take S locks, so readers never block writers and writers never block readers.
- If two snapshot transactions update the same row, the second one to write fails with **error 3960 (update conflict)** and its transaction is rolled back. This prevents lost updates.
- Must be enabled per database:

```sql
ALTER DATABASE TechNotesDb SET ALLOW_SNAPSHOT_ISOLATION ON;

SET TRANSACTION ISOLATION LEVEL SNAPSHOT;
BEGIN TRAN;
    SELECT SUM(Amount) FROM Claims;     -- 605000, stays 605000 for this transaction
    -- even if another session inserts claims now
COMMIT;
```

### READ COMMITTED SNAPSHOT (RCSI)

- Not a separate `SET` level: it is a **database option** that changes how READ COMMITTED behaves.
- Each **statement** sees data as of the moment the statement started (statement-level consistency), using row versions instead of S locks.
- Readers don't block writers and vice versa. Writers still block writers.
- No update conflict errors (unlike SNAPSHOT); lost updates are still possible.
- **Default ON in Azure SQL Database.** Off by default in on-premises SQL Server.

```sql
ALTER DATABASE TechNotesDb SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;  -- needs exclusive access
```

**Row versions** are stored in the **version store** in `tempdb` (or, with Accelerated Database Recovery in SQL Server 2019+, in the database's persistent version store). Long-running transactions keep old versions alive, so watch tempdb size. Each versioned row also gets a 14-byte overhead.

### Which problems each level prevents

| Isolation level | Dirty read | Non-repeatable read | Phantom | Lost update | Mechanism |
| --- | --- | --- | --- | --- | --- |
| READ UNCOMMITTED | Possible | Possible | Possible | Possible | No S locks |
| READ COMMITTED | **Prevented** | Possible | Possible | Possible | S locks released after each read |
| READ COMMITTED SNAPSHOT | **Prevented** | Possible | Possible | Possible | Statement-level versions |
| REPEATABLE READ | **Prevented** | **Prevented** | Possible | **Prevented** (one session deadlocks) | S locks held to end |
| SNAPSHOT | **Prevented** | **Prevented** | **Prevented** | **Prevented** (error 3960) | Transaction-level versions |
| SERIALIZABLE | **Prevented** | **Prevented** | **Prevented** | **Prevented** | Key-range locks |

**SNAPSHOT vs SERIALIZABLE:** both avoid phantoms, but SNAPSHOT can allow **write skew** (two transactions each read data, make decisions based on it, and update *different* rows, breaking a rule that spans both). Only SERIALIZABLE fully prevents that.

**Practical choice:** most OLTP systems run READ COMMITTED with **RCSI on**, and use targeted hints (`UPDLOCK`) or SERIALIZABLE only for the few transactions that need it.

## 4. NOLOCK and Its Risks

`WITH (NOLOCK)` is the same as READ UNCOMMITTED for one table. It is very common in legacy code "to make queries faster", but the results can be wrong.

```sql
SELECT Status, COUNT(*) FROM Claims WITH (NOLOCK) GROUP BY Status;
```

| Risk | Explanation |
| --- | --- |
| Dirty reads | Rows from transactions that later roll back |
| **Missing rows** | A row moved by a page split behind your scan is skipped |
| **Duplicate rows** | A row moved ahead of your scan is read twice |
| Torn reads of LOB data | Inconsistent large values |
| Error 601 | "Could not continue scan with NOLOCK due to data movement" |
| Not truly lock-free | Still takes schema-stability (Sch-S) locks, so it waits on `ALTER TABLE` |

**Better alternative:** turn on RCSI. Readers stop blocking writers, and they read **committed** data.

NOLOCK is acceptable only for rough monitoring queries where an approximate answer is fine. Never for money, claims or anything that drives decisions.

## 5. Lock Types (Modes)

| Mode | Name | Taken by | Purpose |
| --- | --- | --- | --- |
| **S** | Shared | `SELECT` (under locking levels) | Many readers at once; blocks writers |
| **X** | Exclusive | `INSERT`, `UPDATE`, `DELETE` | Only one writer; blocks everyone (except NOLOCK readers) |
| **U** | Update | `UPDATE` while searching for rows; `UPDLOCK` hint | "I'll probably write this": compatible with S but not with another U. Converts to X when the row is changed. Prevents the classic conversion deadlock |
| **IS** | Intent shared | Placed on page/table above S locks | Tells others "someone has S locks below" |
| **IX** | Intent exclusive | Placed on page/table above X locks | "Someone has X locks below" |
| **SIX** | Shared with intent exclusive | Reading a whole table while updating some rows | S on the table + IX |
| **Sch-S** | Schema stability | Every query during compile/execute | Prevents the table being altered while in use |
| **Sch-M** | Schema modification | `ALTER TABLE`, `DROP`, index rebuild (offline) | Blocks everything, including NOLOCK reads |
| **Key-range** | RangeS-S, RangeI-N, ... | SERIALIZABLE | Lock gaps between keys to stop phantoms |

**Why intent locks exist:** if Session A holds an X lock on one row in `Claims`, Session B asking for a table-level S lock would otherwise have to scan all row locks to find conflicts. The IX lock on the table lets SQL Server see the conflict immediately.

**Compatibility matrix** (Y = both can be held at once)

| Requested \ Held | IS | S | U | IX | SIX | X |
| --- | --- | --- | --- | --- | --- | --- |
| **IS** | Y | Y | Y | Y | Y | N |
| **S** | Y | Y | Y | N | N | N |
| **U** | Y | Y | N | N | N | N |
| **IX** | Y | N | N | Y | N | N |
| **SIX** | Y | N | N | N | N | N |
| **X** | N | N | N | N | N | N |

**What an `UPDATE` of one claim typically holds**

```text
Database  TechNotesDb   S    (every connection holds a DB-level S lock)
Object    Claims        IX
Page      1:312         IX
Key       (ClaimId 1003) X
```

## 6. Lock Granularity and Escalation

SQL Server can lock at different levels:

| Resource | Example | Notes |
| --- | --- | --- |
| `RID` | One row in a heap | Tables without a clustered index |
| `KEY` | One row in an index | Most common for indexed tables |
| `PAGE` | One 8 KB page | Many rows at once |
| `EXTENT` | 8 pages | Allocation |
| `HOBT` / partition | One partition | With partition-level escalation |
| `OBJECT` | Whole table | Table lock |
| `DATABASE` | Whole database | Shared lock held by every connection |

Fine-grained locks (row) give the best concurrency but cost memory (about 96 bytes each). Coarse locks (table) are cheap but block more.

**Lock escalation**

When one statement holds **about 5,000 locks on a single table** (or index/partition), or lock memory gets too high, SQL Server tries to replace them with one **table** lock (or partition lock). If a conflicting lock exists, it keeps trying as more locks are taken.

```sql
-- A big update may escalate to an X table lock and block all readers of Claims
UPDATE Claims SET Status = 'Settled' WHERE Status = 'Approved';

-- Control escalation per table
ALTER TABLE Claims SET (LOCK_ESCALATION = AUTO);     -- partition level if partitioned
ALTER TABLE Claims SET (LOCK_ESCALATION = TABLE);    -- default
ALTER TABLE Claims SET (LOCK_ESCALATION = DISABLE);  -- avoid escalation in most cases
```

**Avoid escalation problems** by updating in batches (`TOP (4000)`), indexing so fewer rows are touched, and keeping transactions short.

**Common lock hints**

| Hint | Effect |
| --- | --- |
| `NOLOCK` / `READUNCOMMITTED` | No S locks (dirty reads) |
| `HOLDLOCK` / `SERIALIZABLE` | Hold locks to the end with range locks |
| `UPDLOCK` | Take U locks instead of S; hold to end of transaction |
| `ROWLOCK` / `PAGLOCK` / `TABLOCK` | Request granularity (SQL Server may still escalate) |
| `TABLOCKX` | Exclusive table lock |
| `READPAST` | Skip locked rows (queue-processing pattern) |
| `NOWAIT` | Fail immediately instead of waiting |

**Queue pattern with READPAST**

```sql
-- Several workers pick the next pending claim without blocking each other
BEGIN TRAN;
SELECT TOP (1) ClaimId
FROM   Claims WITH (UPDLOCK, READPAST, ROWLOCK)
WHERE  Status = 'Pending'
ORDER BY ClaimDate;          -- worker 1 gets 1002 (2025-09-02); worker 2 skips it and gets 1007
-- process it...
COMMIT;
```

**SQL Server 2025 / Azure SQL:** *optimized locking* (requires Accelerated Database Recovery) uses transaction-ID locking and "lock after qualification", so updates hold far fewer row locks for less time and lock escalation is much rarer.

## 7. Blocking vs Deadlock

| | Blocking | Deadlock |
| --- | --- | --- |
| What | Session B waits for a lock Session A holds | A waits for B **and** B waits for A (a cycle) |
| Resolves itself? | Yes, when A commits/rolls back | No, never; SQL Server must kill one |
| Normal? | Yes, short blocking is normal | Should be rare; a design problem if frequent |
| Error | None (or 1222 lock timeout if `LOCK_TIMEOUT` set) | **1205** for the victim |

**Lock timeout**

```sql
SET LOCK_TIMEOUT 5000;     -- wait at most 5 s for a lock (-1 = forever, the default; 0 = don't wait)
SELECT * FROM Claims WHERE ClaimId = 1003;
-- Msg 1222: Lock request time out period exceeded.
```

Note that error 1222 does **not** roll back the transaction; handle it yourself.

## 8. A Deadlock Example

Two procedures update `Claims` and `Policies` in **opposite order**.

```sql
-- Session A: settle claim, then reduce policy's remaining cover
BEGIN TRAN;
UPDATE Claims   SET Status = 'Settled'                  WHERE ClaimId  = 1003;  -- (1) X lock on claim 1003
                                                                                 -- ...
UPDATE Policies SET SumInsured = SumInsured - 30000     WHERE PolicyId = 2;     -- (3) waits for B

-- Session B: adjust the policy, then touch the claim
BEGIN TRAN;
UPDATE Policies SET SumInsured = SumInsured + 50000     WHERE PolicyId = 2;     -- (2) X lock on policy 2
UPDATE Claims   SET ApprovedAmount = 30000              WHERE ClaimId  = 1003;  -- (4) waits for A -> cycle
```

```mermaid
flowchart LR
    A["Session A<br/>holds X on Claims 1003"] -- "wants X on Policies 2" --> P[(Policies 2)]
    B["Session B<br/>holds X on Policies 2"] -- "wants X on Claims 1003" --> C[(Claims 1003)]
    P -. held by .-> B
    C -. held by .-> A
```

After a few seconds one session gets:

```text
Msg 1205, Level 13, State 51, Line 3
Transaction (Process ID 57) was deadlocked on lock resources with another process
and has been chosen as the deadlock victim. Rerun the transaction.
```

The victim's whole transaction is **rolled back**; the other session continues and can commit.

**How SQL Server picks the victim**

1. A background **lock monitor** thread checks for cycles every 5 seconds (more often when deadlocks are being found, down to about 100 ms).
2. It compares **`DEADLOCK_PRIORITY`**: the session with the **lower** priority is the victim.
3. If priorities are equal, it picks the transaction that is **cheapest to roll back** (least log used).
4. If still equal, it chooses randomly.

```sql
SET DEADLOCK_PRIORITY LOW;      -- LOW (-5), NORMAL (0, default), HIGH (5), or -10..10
-- use LOW for reports / background jobs so user transactions win
```

## 9. Preventing Deadlocks

| Technique | Why it helps |
| --- | --- |
| **Access objects in the same order** everywhere (e.g. always `Policies` then `Claims`) | No cycle can form |
| **Keep transactions short** | Locks are held for less time |
| **Good indexes** | Statements touch and lock fewer rows; no scans that lock everything |
| **Use `UPDLOCK` on read-then-update** | Prevents the S-to-X conversion deadlock |
| **Use RCSI / SNAPSHOT** | Readers stop taking S locks, removing reader-writer deadlocks |
| Avoid user interaction inside transactions | Same as short transactions |
| Lower isolation where safe | REPEATABLE READ / SERIALIZABLE deadlock much more |
| **Retry logic** | Deadlocks can't be eliminated completely; retry the victim |

**The conversion deadlock (read then update)**

```sql
-- Both sessions run this at the same time under REPEATABLE READ
BEGIN TRAN;
SELECT Salary FROM Employees WHERE EmpId = 6;             -- both get S on Kabir
UPDATE Employees SET Salary = Salary + 1000 WHERE EmpId = 6;  -- both want X, both wait -> 1205
COMMIT;

-- Fix: take a U lock at read time; the second session waits at the SELECT instead
SELECT Salary FROM Employees WITH (UPDLOCK) WHERE EmpId = 6;
```

**Retry on deadlock in T-SQL**

```sql
DECLARE @Retry INT = 3;
WHILE @Retry > 0
BEGIN
    BEGIN TRY
        BEGIN TRAN;
            UPDATE Policies SET SumInsured = SumInsured - 30000 WHERE PolicyId = 2;
            UPDATE Claims   SET Status = 'Settled'              WHERE ClaimId  = 1003;
        COMMIT;
        BREAK;                                         -- success
    END TRY
    BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK;
        IF ERROR_NUMBER() = 1205 AND @Retry > 1
        BEGIN
            SET @Retry -= 1;
            WAITFOR DELAY '00:00:00.200';              -- small back-off
        END
        ELSE
            THROW;                                     -- other error, or out of retries
    END CATCH;
END;
```

In .NET, use a retry policy (for example Polly, or EF Core's `EnableRetryOnFailure`, which treats 1205 as transient) and retry the **whole** unit of work, not just the failed statement.

## 10. Finding Locks, Blocking and Deadlocks

**Current locks: sys.dm_tran_locks**

```sql
SELECT  l.request_session_id   AS spid,
        l.resource_type,                        -- KEY, PAGE, OBJECT, DATABASE...
        OBJECT_NAME(p.object_id) AS table_name,
        l.request_mode,                         -- S, X, U, IX...
        l.request_status                        -- GRANT, WAIT, CONVERT
FROM    sys.dm_tran_locks l
LEFT JOIN sys.partitions p ON p.hobt_id = l.resource_associated_entity_id
WHERE   l.resource_database_id = DB_ID('TechNotesDb')
ORDER BY spid;
```

**Who is blocking whom**

```sql
EXEC sp_who2;                     -- look at the BlkBy column

SELECT r.session_id, r.blocking_session_id, r.wait_type, r.wait_time, t.text
FROM   sys.dm_exec_requests r
CROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t
WHERE  r.blocking_session_id <> 0;
```

The session at the head of the chain (blocking others but not blocked itself) is the one to look at. `KILL <spid>` ends it and rolls back its transaction (use with care).

**Deadlock graphs from the system_health Extended Events session**

`system_health` runs by default and captures every `xml_deadlock_report`.

```sql
SELECT  x.value('@timestamp', 'datetime2')      AS deadlock_time_utc,
        x.query('(data/value/deadlock)[1]')      AS deadlock_graph
FROM (
    SELECT CAST(event_data AS XML) AS ed
    FROM   sys.fn_xe_file_target_read_file('system_health*.xel', NULL, NULL, NULL)
    WHERE  object_name = 'xml_deadlock_report'
) AS f
CROSS APPLY f.ed.nodes('/event') AS e(x)
ORDER BY deadlock_time_utc DESC;
```

Save the graph as a `.xdl` file and open it in SSMS to see the processes, the resources, and which one was the victim. Other options: trace flag 1222 (writes deadlocks to the error log), a custom Extended Events session, or the **Blocked Process Report** (`sp_configure 'blocked process threshold'`) for long blocking.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Concurrency problems: dirty read, non-repeatable read, phantom, lost update.
- Default level is READ COMMITTED; S locks are released after each read.
- REPEATABLE READ holds S locks to the end; SERIALIZABLE adds key-range locks.
- SNAPSHOT and RCSI use row versioning: readers don't block writers. SNAPSHOT is transaction-level, RCSI is statement-level.
- SNAPSHOT raises error 3960 on update conflicts; RCSI is the default in Azure SQL Database.
- NOLOCK can return uncommitted, missing or duplicate rows. Prefer RCSI.
- Lock modes: S, X, U, intent (IS/IX/SIX), schema (Sch-S/Sch-M). U prevents conversion deadlocks.
- Escalation happens at about 5,000 locks on one object; batch large changes.
- Blocking is waiting; a deadlock is a cycle. SQL Server kills the victim with error 1205 based on `DEADLOCK_PRIORITY`, then rollback cost.
- Prevent deadlocks with consistent access order, short transactions, indexes, `UPDLOCK`, versioning, and retry logic.

**Cheat sheet**

```sql
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED | READ COMMITTED
                              | REPEATABLE READ | SNAPSHOT | SERIALIZABLE;
ALTER DATABASE TechNotesDb SET ALLOW_SNAPSHOT_ISOLATION ON;
ALTER DATABASE TechNotesDb SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
DBCC USEROPTIONS;                                   -- current isolation level

SELECT ... FROM T WITH (NOLOCK);                    -- dirty reads
SELECT ... FROM T WITH (UPDLOCK, HOLDLOCK);         -- lock for later update
SELECT TOP (1) ... WITH (UPDLOCK, READPAST, ROWLOCK);  -- queue
ALTER TABLE T SET (LOCK_ESCALATION = AUTO | TABLE | DISABLE);

SET LOCK_TIMEOUT 5000;                              -- error 1222 after 5 s
SET DEADLOCK_PRIORITY LOW;                          -- prefer me as the victim

SELECT * FROM sys.dm_tran_locks;
SELECT session_id, blocking_session_id FROM sys.dm_exec_requests WHERE blocking_session_id <> 0;
EXEC sp_who2;
-- system_health: object_name = 'xml_deadlock_report'
```

**Checklist**

- [ ] Reproduce a dirty read, non-repeatable read and phantom with two sessions
- [ ] Explain and fix a lost update three ways (atomic update, UPDLOCK, optimistic check)
- [ ] Fill in the isolation-level vs problem table from memory
- [ ] Explain SNAPSHOT vs RCSI and how to enable each
- [ ] List at least four risks of NOLOCK
- [ ] Explain S, X, U and intent locks and the compatibility rules
- [ ] Describe lock escalation and how to avoid it
- [ ] Create a deadlock, read the 1205 error and find the graph in system_health
- [ ] Write a deadlock retry loop in T-SQL

**Interview questions (short answers)**

1. **What is the default isolation level in SQL Server?** READ COMMITTED (with RCSI on by default in Azure SQL Database).
2. **What is a dirty read?** Reading another transaction's uncommitted change, which may later be rolled back.
3. **Non-repeatable read vs phantom read?** Non-repeatable: an existing row's value changes between reads. Phantom: new rows appear in a repeated range query.
4. **Which level prevents phantoms with locking?** SERIALIZABLE, using key-range locks.
5. **SNAPSHOT vs READ COMMITTED SNAPSHOT?** SNAPSHOT gives a consistent view for the whole transaction and raises update-conflict errors; RCSI gives a consistent view per statement and has no update conflicts.
6. **Where are row versions stored?** In the tempdb version store (or the persistent version store when Accelerated Database Recovery is on).
7. **Why is NOLOCK dangerous?** It can return uncommitted, missing or duplicated rows and can fail with error 601.
8. **What is an update (U) lock for?** It marks a row you intend to change; only one session can hold U, which prevents two readers from deadlocking when both convert to X.
9. **What are intent locks?** Locks on higher levels (page/table) that signal locks below, so table-level lock checks are fast.
10. **What is lock escalation?** Converting many row/page locks (about 5,000 on one object) into a single table or partition lock to save memory.
11. **Blocking vs deadlock?** Blocking is one session waiting on another and resolves itself; a deadlock is a cycle that SQL Server resolves by killing a victim.
12. **How is a deadlock victim chosen?** Lowest `DEADLOCK_PRIORITY` first; if equal, the transaction cheapest to roll back.
13. **What error does the victim get?** 1205, and its transaction is rolled back.
14. **How do you prevent deadlocks?** Same object access order, short transactions, proper indexes, UPDLOCK for read-then-write, row versioning, and retry on 1205.
15. **How do you find past deadlocks?** Query the `xml_deadlock_report` events in the system_health Extended Events session.
