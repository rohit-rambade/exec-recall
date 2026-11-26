# Indexes

How SQL Server finds rows quickly: B-tree structure, heaps vs clustered tables, clustered and nonclustered indexes, key lookups and covering indexes, composite, unique, filtered and columnstore indexes, seeks vs scans, SARGable predicates, the write cost of indexes, fragmentation, fill factor, missing-index DMVs, and a worked design for the `Claims` table.

> **Note on the sample data:** the sample tables have only a handful of rows, so the optimizer will often scan them whatever indexes exist (a scan of one page is the cheapest plan). The plans described below are what you get on realistic volumes. To see them on the sample data, imagine `Claims` holding millions of rows, or add an index hint while experimenting.

## 1. What an Index Is and the B-tree Structure

An index is a separate, sorted structure that lets SQL Server jump to the rows it needs instead of reading the whole table, like the index at the back of a book.

SQL Server stores data in **8 KB pages**, grouped into 64 KB **extents** (8 pages). Rowstore indexes are **B-trees** (balanced trees) of pages:

- **Root page:** the single top page; holds key ranges pointing to the level below.
- **Intermediate pages:** more key ranges, pointing further down. Large indexes have several intermediate levels.
- **Leaf pages:** the bottom level. In a clustered index the leaf pages **are the data rows**. In a nonclustered index the leaf holds the index key, any INCLUDE columns, and a row locator back to the table.
- Pages at each level are joined in a **doubly linked list**, so range scans can walk sideways in key order.

```mermaid
flowchart TB
    R["Root page<br/>1001 | 1004 | 1007"] --> I1["Intermediate<br/>1001 .. 1003"]
    R --> I2["Intermediate<br/>1004 .. 1006"]
    R --> I3["Intermediate<br/>1007 .."]
    I1 --> L1["Leaf: 1001, 1002, 1003<br/>(full rows if clustered)"]
    I2 --> L2["Leaf: 1004, 1005, 1006"]
    I3 --> L3["Leaf: 1007"]
    L1 <--> L2
    L2 <--> L3
```

Because the tree is balanced, finding any one key costs the same number of page reads: the **depth** of the tree. Even a table of tens of millions of rows usually has a depth of only 3 or 4, so a seek reads 3 or 4 pages instead of millions.

## 2. Heap vs Clustered Table

| | Heap | Clustered table |
| --- | --- | --- |
| Definition | Table with **no clustered index** | Table whose rows are stored in a clustered index B-tree |
| Row order | No order; rows go wherever there is space | Logically sorted by the clustering key |
| Row locator used by nonclustered indexes | RID (file:page:slot) | The clustering key |
| Finding one row without another index | Full table scan | Seek on the clustering key |
| Updates that grow a row | Can leave **forwarding pointers** (extra reads) | Page splits instead |
| Typical use | Staging tables for bulk loads | Almost every OLTP table |

Every table in the sample database is a clustered table, because `PRIMARY KEY` creates a **clustered index by default** (unless a clustered index already exists or you write `PRIMARY KEY NONCLUSTERED`).

```sql
EXEC sp_helpindex 'dbo.Claims';
```

```text
index_name                    index_description                                   index_keys
----------------------------  --------------------------------------------------  ----------
PK__Claims__xxxxxxxxxxxxxxxx  clustered, unique, primary key located on PRIMARY    ClaimId
```

(The name is auto-generated because the sample script does not name the constraint.)

**Foreign keys do not create indexes.** `Claims.PolicyId` and `Claims.HospitalId` have FKs but no index; you add those yourself (section 13).

**Choosing a clustering key: make it NUSE**

- **Narrow:** it is copied into every nonclustered index row.
- **Unique:** otherwise SQL Server adds a hidden 4-byte "uniquifier".
- **Static:** changing it moves the row and updates every nonclustered index.
- **Ever-increasing:** new rows go to the end, avoiding page splits (`INT IDENTITY`, `SEQUENCE`). A random `NEWID()` GUID causes splits and fragmentation; `NEWSEQUENTIALID()` is better if you must use GUIDs.

## 3. Clustered vs Nonclustered Indexes

```sql
-- Clustered: defines the physical (logical) order of the table itself
-- (already exists on Claims via the PK)

-- Nonclustered: a separate B-tree pointing back to the table
CREATE NONCLUSTERED INDEX IX_Claims_PolicyId
    ON dbo.Claims (PolicyId);
```

| | Clustered | Nonclustered |
| --- | --- | --- |
| How many per table | 1 | Up to 999 |
| Leaf level contains | The full data rows | Key + INCLUDE columns + row locator |
| Extra storage | None (it is the table) | A copy of the key/included columns |
| Created by default by | `PRIMARY KEY` | `UNIQUE` constraint |
| Best for | Range queries on the key, the main access path | Searching on other columns |
| Needs a lookup for other columns? | Never | Yes, unless the index covers the query |
| Max key size | 900 bytes | 1,700 bytes (SQL Server 2016+) |
| Max key columns | 32 (2016+) | 32 key + up to 1,023 included |

## 4. Key Lookups and Covering Indexes

With only `IX_Claims_PolicyId (PolicyId)` in place:

```sql
SELECT ClaimId, PolicyId, Amount, Status
FROM dbo.Claims
WHERE PolicyId = 3;
-- ClaimId  PolicyId  Amount   Status
-- 1005     3         250000   Settled
-- 1006     3          60000   Settled
```

The plan on a large table:

1. **Index Seek** on `IX_Claims_PolicyId` finds the two entries for PolicyId 3. The leaf row has `PolicyId` and, as the row locator, `ClaimId`.
2. `Amount` and `Status` are not in that index, so for **each row** SQL Server does a **Key Lookup** into the clustered index (a heap would show **RID Lookup**).
3. A **Nested Loops** operator joins the two.

A key lookup is cheap for a few rows but costs a full B-tree descent per row. For thousands of rows the optimizer will give up and scan the whole table instead: this "tipping point" is often reached at a small percentage of the table.

**Fix: a covering index.** An index *covers* a query when it contains every column the query needs. Add the non-searched columns with `INCLUDE`: they are stored only at the leaf level, not in the key, so they do not affect sort order and do not count toward the key size limit.

```sql
CREATE NONCLUSTERED INDEX IX_Claims_PolicyId
    ON dbo.Claims (PolicyId)
    INCLUDE (Amount, Status)
    WITH (DROP_EXISTING = ON);     -- replace the old definition in one step
```

Now the plan is a single **Index Seek** with no lookup.

| Put a column in... | When |
| --- | --- |
| The **key** | It is used for searching (`WHERE`, `JOIN`), ordering or grouping |
| **INCLUDE** | It is only returned in `SELECT` (or used in a residual filter) |
| Neither | It is not used by the query |

You never need to include the clustering key (`ClaimId`): it is already in every nonclustered index as the row locator.

## 5. Composite Indexes and Column Order

A composite (multi-column) index is sorted by the first column, then by the second within each first value, and so on, like a phone book sorted by surname then first name.

```sql
CREATE NONCLUSTERED INDEX IX_Claims_Status_ClaimDate
    ON dbo.Claims (Status, ClaimDate)
    INCLUDE (Amount);
```

Logical order of the leaf level:

```text
Status    ClaimDate    ClaimId  Amount
Approved  2025-07-15   1003      30000
Pending   2025-09-02   1002     120000
Pending   2025-11-05   1007      15000
Rejected  2025-12-01   1004      85000
Settled   2024-03-20   1005     250000
Settled   2024-08-11   1006      60000
Settled   2025-05-10   1001      45000
```

**Leftmost-prefix rule:** the index can be **sought** only on a leading part of its key.

```sql
-- Seek on both columns
SELECT ClaimId, Amount FROM dbo.Claims
WHERE Status = 'Settled' AND ClaimDate >= '2024-06-01';
-- 1006   60000
-- 1001   45000

-- Seek on the leading column only
SELECT ClaimId, Amount FROM dbo.Claims
WHERE Status = 'Pending';
-- 1002  120000
-- 1007   15000

-- Cannot seek: ClaimDate is not the leading column -> index or table SCAN
SELECT ClaimId, Amount FROM dbo.Claims
WHERE ClaimDate >= '2025-01-01';
```

**Choosing the column order**

1. **Equality columns first** (`Status = ...`).
2. Then **range / inequality** columns (`ClaimDate >= ...`). After a range column, later key columns cannot be used for seeking, only as residual filters.
3. Then columns needed for **ORDER BY** / GROUP BY, if you want to avoid a sort.
4. Among equality columns, think about which queries share the index; selectivity matters less than making the index usable by the most important queries.

Because the index above is sorted by `ClaimDate` within each `Status`, this query needs **no Sort operator**:

```sql
SELECT ClaimId, ClaimDate, Amount
FROM dbo.Claims
WHERE Status = 'Settled'
ORDER BY ClaimDate;
-- 1005  2024-03-20  250000
-- 1006  2024-08-11   60000
-- 1001  2025-05-10   45000
```

An index on `(A, B)` makes a separate index on `(A)` redundant. An index on `(B, A)` is a different index.

## 6. Unique Indexes

A unique index guarantees no duplicate key values and gives the optimizer extra information (at most one row matches an equality seek).

```sql
-- What a UNIQUE constraint creates behind the scenes
CREATE UNIQUE NONCLUSTERED INDEX UX_Policies_PolicyNo ON dbo.Policies (PolicyNo);
-- (Policies already has this via the UNIQUE constraint in the sample script)
```

**NULL handling:** a unique index treats NULLs as equal, so it allows **only one NULL**. `Employees.Email` has one NULL (Sahil), so a plain unique index would work today but fail for the next employee without an email. Use a filtered unique index to allow many NULLs:

```sql
CREATE UNIQUE NONCLUSTERED INDEX UX_Employees_Email
    ON dbo.Employees (Email)
    WHERE Email IS NOT NULL;

INSERT INTO dbo.Employees (EmpId, Name, DeptId, ManagerId, Salary, HireDate, Email)
VALUES (10, 'Test', 1, 1, 30000, '2025-01-01', 'rohit@example.com');
-- Error 2601: Cannot insert duplicate key row ... with unique index 'UX_Employees_Email'
```

| | UNIQUE constraint | Unique index |
| --- | --- | --- |
| Implemented as | A unique index | Itself |
| Can be filtered / have INCLUDE | No | Yes |
| Can be referenced by a FK | Yes | Yes |
| Shows intent as a business rule | Clearer | Less clear |

## 7. Filtered Indexes

A filtered index (SQL Server 2008+) indexes only rows matching a `WHERE` clause. It is smaller, cheaper to maintain and has more accurate statistics.

```sql
-- The claims team's work queue only ever looks at pending claims
CREATE NONCLUSTERED INDEX IX_Claims_Pending
    ON dbo.Claims (ClaimDate)
    INCLUDE (PolicyId, Amount)
    WHERE Status = 'Pending';

SELECT ClaimId, ClaimDate, Amount
FROM dbo.Claims
WHERE Status = 'Pending'
ORDER BY ClaimDate;
-- 1002  2025-09-02  120000
-- 1007  2025-11-05   15000
```

The index holds 2 entries instead of 7; in production, pending claims might be 1% of the table.

**Gotchas**

- The query predicate must match the filter at compile time. `WHERE Status = @Status` in a parameterized query usually cannot use it, because the plan must work for any value. Use a literal, `OPTION (RECOMPILE)`, or dynamic SQL.
- Filters allow only simple comparisons (`=`, `<`, `IN`, `IS NULL`, `AND`); no `OR` across columns, no functions, no `LIKE`.
- Sessions that modify the table need the standard SET options (`ANSI_NULLS`, `QUOTED_IDENTIFIER` ON, etc.), which are the defaults for modern drivers.

## 8. Columnstore Indexes (Brief)

A columnstore index stores data **by column** instead of by row, compressed in row groups of up to about 1 million rows. Queries read only the columns they need and run in **batch mode**, processing about 900 rows at a time.

```sql
-- Nonclustered columnstore for analytics on an OLTP table (updatable since SQL Server 2016)
CREATE NONCLUSTERED COLUMNSTORE INDEX NCCI_Claims
    ON dbo.Claims (ClaimDate, HospitalId, PolicyId, Amount, ApprovedAmount, Status);

-- Typical query that benefits on large tables
SELECT HospitalId, SUM(Amount) AS Total
FROM dbo.Claims
GROUP BY HospitalId;
-- 1   145000
-- 2   150000
-- 3   310000
```

| | Rowstore (B-tree) | Columnstore |
| --- | --- | --- |
| Best for | Seeks, singleton lookups, OLTP | Scans and aggregations over millions of rows |
| Compression | Optional (row/page) | High, built in (often 5-10x) |
| Execution | Row mode (batch mode on rowstore 2019+) | Batch mode |
| Typical use | Transactional tables | Data warehouse fact tables, reporting |

Clustered columnstore (CCI) makes the whole table columnstore; it is the default choice for large fact tables.

## 9. Index Seek vs Index Scan

| Operator | What it does | Usually means |
| --- | --- | --- |
| **Index Seek / Clustered Index Seek** | Navigates the B-tree to a key or range | Selective, SARGable predicate on a leading key column |
| **Index Scan / Clustered Index Scan** | Reads every leaf page (or until TOP is satisfied) | No usable index, non-SARGable predicate, or most rows are needed anyway |
| **Table Scan** | Reads a whole heap | Heap with no useful index |
| **Key Lookup / RID Lookup** | Fetches missing columns for each row found | Index does not cover the query |

A scan is not always bad: for a small table, or a query returning most rows, it is the cheapest plan. A seek is not always good: a "seek" whose range covers the whole index is really a scan. Check the **number of rows read** vs rows returned in the actual plan.

## 10. SARGable Predicates

A predicate is **SARGable** (Search ARGument-able) when SQL Server can use an index seek for it. The rule: **leave the indexed column bare** on one side of the comparison.

Assume an index on `Claims(ClaimDate)`:

```sql
-- Not SARGable: function on the column, every row must be computed
SELECT ClaimId FROM dbo.Claims WHERE YEAR(ClaimDate) = 2025;

-- SARGable rewrite: half-open range
SELECT ClaimId FROM dbo.Claims
WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01';
-- 1001, 1002, 1003, 1004, 1007   (5 rows, both versions)
```

| Not SARGable | SARGable rewrite |
| --- | --- |
| `WHERE YEAR(ClaimDate) = 2025` | `WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01'` |
| `WHERE Amount * 1.18 > 100000` | `WHERE Amount > 100000 / 1.18` |
| `WHERE ISNULL(ApprovedAmount, 0) = 0` | `WHERE ApprovedAmount = 0 OR ApprovedAmount IS NULL` |
| `WHERE LEFT(Name, 2) = 'Ra'` | `WHERE Name LIKE 'Ra%'` |
| `WHERE Name LIKE '%Kumar'` | No direct fix: full-text search or a reversed computed column |
| `WHERE CONVERT(VARCHAR(10), ClaimDate, 120) = '2025-05-10'` | `WHERE ClaimDate = '2025-05-10'` |
| `WHERE PolicyNo = N'POL-1001'` (NVARCHAR vs VARCHAR column) | `WHERE PolicyNo = 'POL-1001'` (match the column's type) |

Note: `CAST(datetimeColumn AS DATE) = '2025-05-10'` is a special case that SQL Server can still seek, but do not rely on such exceptions; write bare columns.

## 11. The Cost of Indexes on Writes

Every nonclustered index is a copy of some columns that must be kept in sync.

- **INSERT:** a new entry in every index on the table (filtered indexes only if the row matches).
- **DELETE:** an entry removed from every index.
- **UPDATE:** only indexes containing a changed column are touched, but changing a key column is a delete plus an insert in that index.
- More indexes mean more **transaction log**, more **locks**, more **page splits**, more **memory** (buffer pool), bigger **backups**, and longer **maintenance**.
- More indexes also give the optimizer more plans to consider.

**Guidelines**

- Index for your most important and frequent queries, not for every possible query.
- Consolidate: one index `(PolicyId) INCLUDE (Amount, Status)` beats two narrow overlapping ones.
- Remove unused and duplicate indexes. Check usage:

```sql
SELECT OBJECT_NAME(s.object_id) AS TableName, i.name AS IndexName,
       s.user_seeks, s.user_scans, s.user_lookups, s.user_updates
FROM sys.dm_db_index_usage_stats s
JOIN sys.indexes i ON i.object_id = s.object_id AND i.index_id = s.index_id
WHERE s.database_id = DB_ID()
  AND OBJECT_NAME(s.object_id) = 'Claims';
-- An index with many user_updates and zero seeks/scans/lookups is a candidate to drop.
-- These counters reset when SQL Server restarts.
```

## 12. Fragmentation, REORGANIZE vs REBUILD, Fill Factor

**Fragmentation types**

- **Logical (external) fragmentation:** the logical order of leaf pages no longer matches their physical order, usually from **page splits** when a row is inserted into a full page. Hurts large range scans from disk.
- **Low page density (internal fragmentation):** pages are partly empty, so more pages (and memory) are needed for the same rows.

**Measure it**

```sql
SELECT i.name AS IndexName,
       ips.index_type_desc,
       ips.avg_fragmentation_in_percent,
       ips.avg_page_space_used_in_percent,   -- NULL in LIMITED mode; use 'SAMPLED' or 'DETAILED'
       ips.page_count
FROM sys.dm_db_index_physical_stats(DB_ID(), OBJECT_ID('dbo.Claims'), NULL, NULL, 'LIMITED') AS ips
JOIN sys.indexes i
  ON i.object_id = ips.object_id AND i.index_id = ips.index_id;
```

**Fix it**

```sql
ALTER INDEX IX_Claims_PolicyId ON dbo.Claims REORGANIZE;
ALTER INDEX IX_Claims_PolicyId ON dbo.Claims REBUILD WITH (ONLINE = ON);   -- ONLINE needs Enterprise/Azure SQL
ALTER INDEX ALL ON dbo.Claims REBUILD;
```

| | REORGANIZE | REBUILD |
| --- | --- | --- |
| What it does | Reorders and compacts leaf pages in place | Builds a brand-new copy of the index, drops the old |
| Online | Always | Offline by default; `ONLINE = ON` in Enterprise/Azure |
| Can be stopped | Yes, keeps progress made | Only if `RESUMABLE = ON` (2017+) |
| Updates statistics | No | Yes, with full scan |
| Log and space | Lighter | Heavier; needs room for a full copy |
| Traditional threshold | 5% to 30% fragmentation | Above 30% |

**Traditional guidance** (from Microsoft's older documentation): ignore below 5%, REORGANIZE between 5% and 30%, REBUILD above 30%, and ignore small indexes (fewer than about 1,000 pages). Current guidance is more cautious: on SSD storage logical fragmentation matters much less, and frequent rebuilds can cost more than they save. Updating **statistics** often matters more than defragmenting.

**Fill factor** controls how full SQL Server makes each leaf page **when the index is built or rebuilt** (not afterwards). Default is `0` (same as 100, i.e. full pages).

```sql
ALTER INDEX IX_Claims_PolicyId ON dbo.Claims
REBUILD WITH (FILLFACTOR = 90);   -- leave 10% free space on each leaf page
```

- Lower fill factor = fewer page splits for random inserts, but more pages to read and more memory.
- Keep 100 for ever-increasing keys (`IDENTITY`), where inserts go to the end.
- Consider 80-90 for indexes with random inserts (GUID keys, `PolicyId` in a nonclustered index). `PAD_INDEX = ON` applies the same to intermediate pages.

## 13. Missing-Index DMVs, sp_helpindex and Choosing Indexes for Claims

**Missing-index suggestions.** The optimizer records indexes it wished it had:

```sql
SELECT TOP (20)
       d.statement AS TableName,
       d.equality_columns, d.inequality_columns, d.included_columns,
       s.user_seeks, s.avg_total_user_cost, s.avg_user_impact
FROM sys.dm_db_missing_index_details d
JOIN sys.dm_db_missing_index_groups g      ON g.index_handle = d.index_handle
JOIN sys.dm_db_missing_index_group_stats s ON s.group_handle = g.index_group_handle
WHERE d.database_id = DB_ID()
ORDER BY s.user_seeks * s.avg_total_user_cost * s.avg_user_impact DESC;
```

**Use with caution:**

- Suggestions ignore existing indexes, so they often overlap what you already have.
- Column order is naive (equality columns, then inequality columns, in table column order), not tuned.
- Never suggests filtered indexes, columnstore, or key columns for ORDER BY.
- Data resets on restart and is limited in size.
- Many near-identical suggestions should be **merged** into one index, not created one by one.

Treat them as hints to investigate, never as a script to run blindly. The same hint appears as green text in SSMS execution plans.

**sp_helpindex** lists the indexes on a table (it does not show INCLUDE columns or filters; query `sys.indexes` and `sys.index_columns` for those):

```sql
EXEC sp_helpindex 'dbo.Claims';

SELECT i.name, i.type_desc, i.is_unique, i.has_filter, i.filter_definition,
       c.name AS ColumnName, ic.key_ordinal, ic.is_included_column
FROM sys.indexes i
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c        ON c.object_id = ic.object_id AND c.column_id = ic.column_id
WHERE i.object_id = OBJECT_ID('dbo.Claims')
ORDER BY i.name, ic.is_included_column, ic.key_ordinal;
```

**Worked example: indexing Claims**

Start from the workload, not the table. Suppose the application runs:

| # | Query pattern | Frequency |
| --- | --- | --- |
| Q1 | Claims for a policy: `WHERE PolicyId = @p` returning date, amount, status | Very high |
| Q2 | Claims for a hospital in a date range | High |
| Q3 | Pending work queue ordered by date | High, small result |
| Q4 | Monthly totals by hospital and status | Nightly report |
| Q5 | Get one claim by `ClaimId` | Very high |

Design:

```sql
-- Q5: already served by the clustered PK on ClaimId.

-- Q1 (and supports the FK to Policies: faster joins and parent deletes)
CREATE NONCLUSTERED INDEX IX_Claims_PolicyId
    ON dbo.Claims (PolicyId)
    INCLUDE (ClaimDate, Amount, Status);

-- Q2: equality first, then range; also supports the FK to Hospitals
CREATE NONCLUSTERED INDEX IX_Claims_HospitalId_ClaimDate
    ON dbo.Claims (HospitalId, ClaimDate)
    INCLUDE (Amount, ApprovedAmount, Status);

-- Q3: small filtered index
CREATE NONCLUSTERED INDEX IX_Claims_Pending
    ON dbo.Claims (ClaimDate)
    INCLUDE (PolicyId, Amount)
    WHERE Status = 'Pending';

-- Q4: if the table is large and reporting runs on the OLTP server
-- CREATE NONCLUSTERED COLUMNSTORE INDEX NCCI_Claims ON dbo.Claims (...);
```

What **not** to do: an index on `Status` alone (only 4 distinct values, too unselective to seek usefully), or one single-column index per column (the optimizer can rarely combine them well, and every insert pays for all of them).

Check Q2 against the sample data:

```sql
SELECT ClaimId, ClaimDate, Amount, Status
FROM dbo.Claims
WHERE HospitalId = 1
  AND ClaimDate >= '2025-06-01' AND ClaimDate < '2026-01-01';
-- 1007  2025-11-05  15000  Pending
-- 1004  2025-12-01  85000  Rejected
```

Index seek on `(HospitalId = 1, ClaimDate in range)`, rows already in date order.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Rowstore indexes are B-trees: root, intermediate and leaf levels; a seek costs about the tree depth in page reads.
- One clustered index per table; its leaf level is the table. Without one, the table is a heap.
- `PRIMARY KEY` creates a clustered index by default; `UNIQUE` creates a nonclustered one; FKs create **no** index.
- Nonclustered indexes carry the clustering key, so keep the clustering key narrow, unique, static and ever-increasing.
- Key lookups are a sign the index does not cover the query; fix with `INCLUDE` when the query matters.
- Composite indexes: equality columns first, then range columns; seeks need the leading column.
- Write predicates that leave the indexed column bare (SARGable).
- Every index slows inserts, deletes and relevant updates; remove unused ones.
- Use missing-index DMVs as hints, not as instructions.
- Fragmentation thresholds (5%/30%) are rules of thumb; statistics freshness often matters more.

**Cheat sheet**

```sql
-- Create / replace / drop
CREATE NONCLUSTERED INDEX IX_Claims_PolicyId ON dbo.Claims (PolicyId) INCLUDE (Amount, Status);
CREATE UNIQUE INDEX UX_Employees_Email ON dbo.Employees (Email) WHERE Email IS NOT NULL;
CREATE INDEX IX_Claims_Pending ON dbo.Claims (ClaimDate) WHERE Status = 'Pending';
CREATE NONCLUSTERED COLUMNSTORE INDEX NCCI_Claims ON dbo.Claims (ClaimDate, HospitalId, Amount);
CREATE INDEX IX_Claims_PolicyId ON dbo.Claims (PolicyId) INCLUDE (ClaimDate, Amount, Status)
    WITH (DROP_EXISTING = ON);
DROP INDEX IX_Claims_Pending ON dbo.Claims;

-- Maintain
ALTER INDEX IX_Claims_PolicyId ON dbo.Claims REORGANIZE;
ALTER INDEX ALL ON dbo.Claims REBUILD WITH (FILLFACTOR = 90, ONLINE = ON);
ALTER INDEX IX_Claims_PolicyId ON dbo.Claims DISABLE;     -- REBUILD to re-enable
UPDATE STATISTICS dbo.Claims;

-- Inspect
EXEC sp_helpindex 'dbo.Claims';
SELECT * FROM sys.dm_db_index_physical_stats(DB_ID(), OBJECT_ID('dbo.Claims'), NULL, NULL, 'LIMITED');
SELECT * FROM sys.dm_db_index_usage_stats WHERE database_id = DB_ID();
SELECT * FROM sys.dm_db_missing_index_details WHERE database_id = DB_ID();
```

**Checklist**

- [ ] Draw a B-tree and explain root, intermediate and leaf levels
- [ ] Explain heap vs clustered table and what a row locator is
- [ ] Compare clustered and nonclustered indexes from memory
- [ ] Spot a Key Lookup in a plan and remove it with INCLUDE
- [ ] Order the columns of a composite index for a given query
- [ ] Rewrite five non-SARGable predicates
- [ ] Create a filtered unique index that allows multiple NULLs
- [ ] Check fragmentation and choose between REORGANIZE and REBUILD
- [ ] Find unused indexes and evaluate missing-index suggestions critically
- [ ] Design indexes for the Claims table from a list of queries

**Interview questions (short answers)**

1. **What is an index?** A separate sorted structure (usually a B-tree) that lets SQL Server find rows without scanning the whole table.
2. **Clustered vs nonclustered index?** Clustered defines the table's row order and its leaf is the data (one per table); nonclustered is a separate structure with keys and a row locator (up to 999).
3. **What is a heap?** A table without a clustered index; rows have no order and are located by RID.
4. **Does a primary key always create a clustered index?** By default yes, unless a clustered index already exists or you specify NONCLUSTERED.
5. **Does SQL Server index foreign keys automatically?** No. Index FK columns yourself for joins and to speed up parent deletes.
6. **What is a key lookup?** A per-row trip to the clustered index to fetch columns the nonclustered index does not contain.
7. **What is a covering index?** An index containing every column the query needs, so no lookups are required; usually achieved with INCLUDE.
8. **Key column vs INCLUDE column?** Key columns are sorted and searchable; included columns are stored only at the leaf level for retrieval.
9. **What is the leftmost-prefix rule?** A composite index can be sought only on its leading column(s); an index on (A, B) cannot seek on B alone.
10. **What does SARGable mean?** A predicate that can use an index seek, typically because the column is not wrapped in a function or conversion.
11. **When is a scan better than a seek?** When the table is small or the query returns a large fraction of rows.
12. **What is a filtered index?** A nonclustered index over a subset of rows defined by a WHERE clause; smaller and cheaper to maintain.
13. **REORGANIZE vs REBUILD?** Reorganize defragments leaf pages in place, always online, no stats update; rebuild recreates the index, updates statistics, and is offline unless ONLINE = ON.
14. **What is fill factor?** The percentage of each leaf page filled when an index is built or rebuilt, leaving space to reduce page splits.
15. **Why not index every column?** Each index slows writes, uses storage and memory, and single-column indexes rarely serve multi-column queries well.
