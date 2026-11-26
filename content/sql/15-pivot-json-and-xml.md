# PIVOT, JSON & XML

Reshape and exchange data: turn rows into columns with PIVOT (static and dynamic) and back with UNPIVOT, produce and parse JSON with FOR JSON, OPENJSON and the JSON functions, and the essentials of XML in SQL Server. All examples use the `TechNotesDb` tables from the **Sample Database** page.

## 1. PIVOT: Rows to Columns

`PIVOT` turns the distinct values of one column into separate columns and aggregates a value into each cell.

**Goal: claim amounts by year (rows) and status (columns).**

```sql
SELECT Yr, [Approved], [Pending], [Rejected], [Settled]
FROM (
    SELECT YEAR(ClaimDate) AS Yr, Status, Amount     -- only the columns PIVOT needs
    FROM Claims
) AS src
PIVOT (
    SUM(Amount)                                      -- aggregate for each cell
    FOR Status IN ([Approved], [Pending], [Rejected], [Settled])   -- values that become columns
) AS pvt
ORDER BY Yr;
```

```text
Yr    Approved  Pending    Rejected  Settled
----  --------  ---------  --------  ---------
2024  NULL      NULL       NULL      310000.00
2025  30000.00  135000.00  85000.00  45000.00
```

**How it works**

```mermaid
flowchart LR
    S["Source rows (Yr, Status, Amount)"] --> G["Group by every column NOT used in PIVOT (Yr)"]
    G --> C["For each IN value: SUM(Amount) WHERE Status = value"]
    C --> R["One row per Yr, one column per Status"]
```

1. **Grouping columns** = every column in the source that is not the aggregated column or the `FOR` column. Here: `Yr`.
2. **Spreading column** = the `FOR` column (`Status`). Its values listed in `IN (...)` become column names (bracketed identifiers, not strings).
3. **Aggregate** = exactly one aggregate (`SUM`, `COUNT`, `AVG`, `MIN`, `MAX`...).

**Gotchas**

- **Always pivot from a derived table or CTE with only the needed columns.** If you pivot `FROM Claims` directly, `ClaimId`, `PolicyId`, `HospitalId`, `ClaimDate` and `ApprovedAmount` all become grouping columns and you get 7 rows, one per claim, with one filled cell each.
- Empty cells are **NULL** for `SUM`; wrap the output columns: `ISNULL([Approved], 0) AS Approved`.
- The `IN` list must be **hard-coded**. A value not in the list is silently ignored; for changing values use dynamic SQL (section 3).
- Only one aggregate and one spreading column per `PIVOT`. For more, use conditional aggregation or chain several pivots.

**Counting with PIVOT: claims per hospital by status**

```sql
SELECT Hospital, [Approved], [Pending], [Rejected], [Settled]
FROM (
    SELECT h.Name AS Hospital, c.Status, c.ClaimId
    FROM Hospitals h
    LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
) AS src
PIVOT (COUNT(ClaimId) FOR Status IN ([Approved], [Pending], [Rejected], [Settled])) AS pvt
ORDER BY Hospital;
```

```text
Hospital     Approved  Pending  Rejected  Settled
-----------  --------  -------  --------  -------
Apollo Plus  0         0        0         2
City Care    0         1        1         1
Lifeline     1         1        0         0
Sunrise      0         0        0         0
```

`COUNT` gives 0 (not NULL) for empty cells. Sunrise appears because of the `LEFT JOIN`; its NULL status matches none of the columns.

## 2. UNPIVOT: Columns to Rows

`UNPIVOT` rotates columns into rows: each listed column becomes a row with a "name" column and a "value" column.

```sql
WITH pvt AS (
    SELECT Yr, [Approved], [Pending], [Rejected], [Settled]
    FROM (SELECT YEAR(ClaimDate) AS Yr, Status, Amount FROM Claims) AS src
    PIVOT (SUM(Amount) FOR Status IN ([Approved], [Pending], [Rejected], [Settled])) AS p
)
SELECT Yr, Status, Total
FROM pvt
UNPIVOT (
    Total                                                -- new value column
    FOR Status IN ([Approved], [Pending], [Rejected], [Settled])   -- new name column
) AS u
ORDER BY Yr, Status;
```

```text
Yr    Status    Total
----  --------  ---------
2024  Settled   310000.00
2025  Approved  30000.00
2025  Pending   135000.00
2025  Rejected  85000.00
2025  Settled   45000.00
```

5 rows, not 8: **UNPIVOT drops NULL values** (the three empty 2024 cells). UNPIVOT is not an exact inverse of PIVOT: the original 7 claim rows were aggregated away.

**Unpivot two amount columns of Claims**

```sql
SELECT ClaimId, AmountType, Value
FROM (SELECT ClaimId, Amount, ApprovedAmount FROM Claims) AS s
UNPIVOT (Value FOR AmountType IN (Amount, ApprovedAmount)) AS u
WHERE ClaimId IN (1001, 1002);
-- 1001  Amount          45000.00
-- 1001  ApprovedAmount  40000.00
-- 1002  Amount         120000.00     (1002's NULL ApprovedAmount is dropped)
```

All unpivoted columns must have **exactly the same data type** (here both `DECIMAL(12,2)`); otherwise you get a type conflict error and must cast in the derived table.

**The CROSS APPLY (VALUES ...) alternative keeps NULLs and allows mixed expressions**

```sql
SELECT c.ClaimId, v.AmountType, v.Value
FROM Claims c
CROSS APPLY (VALUES ('Amount',         c.Amount),
                    ('ApprovedAmount', c.ApprovedAmount)) AS v(AmountType, Value)
WHERE c.ClaimId IN (1001, 1002)
ORDER BY c.ClaimId, v.AmountType;
-- 1001 Amount 45000.00 | 1001 ApprovedAmount 40000.00
-- 1002 Amount 120000.00 | 1002 ApprovedAmount NULL      <- kept
```

Many developers prefer `CROSS APPLY (VALUES ...)` over `UNPIVOT`: it is more flexible (several value columns at once, computed values, explicit NULL handling) and usually as fast.

## 3. Dynamic PIVOT

When the column values are not known in advance (years, products, statuses added later), build the `IN` list at run time and execute the query with `sp_executesql`.

**Claims by status (rows) and year (columns), for whatever years exist**

```sql
DECLARE @cols NVARCHAR(MAX), @sql NVARCHAR(MAX);

-- 1) Build the column list: [2024], [2025]
SELECT @cols = STRING_AGG(QUOTENAME(Yr), ', ') WITHIN GROUP (ORDER BY Yr)   -- 2017+
FROM (SELECT DISTINCT CAST(YEAR(ClaimDate) AS VARCHAR(4)) AS Yr FROM dbo.Claims) AS y;

-- 2) Build the statement around it
SET @sql = N'
SELECT Status, ' + @cols + N'
FROM (
    SELECT Status, YEAR(ClaimDate) AS Yr, Amount
    FROM dbo.Claims
) AS src
PIVOT (SUM(Amount) FOR Yr IN (' + @cols + N')) AS pvt
ORDER BY Status;';

PRINT @sql;                    -- always inspect generated SQL while developing
EXEC sp_executesql @sql;
```

```text
Status    2024       2025
--------  ---------  ---------
Approved  NULL       30000.00
Pending   NULL       135000.00
Rejected  NULL       85000.00
Settled   310000.00  45000.00
```

**Rules for safe dynamic SQL**

- Wrap every generated identifier in **`QUOTENAME()`**: it adds brackets and escapes `]`, so a value like `Pending]; DROP TABLE Claims;--` cannot break out. This is the defence against **SQL injection** for identifiers.
- Pass **values** as parameters of `sp_executesql`, never by concatenation: `EXEC sp_executesql @sql, N'@FromYear INT', @FromYear = 2024;`.
- Use `NVARCHAR(MAX)` for the SQL string to avoid silent truncation.
- Before 2017, build the column list with `STUFF((SELECT ',' + QUOTENAME(x) ... FOR XML PATH('')), 1, 1, '')` (section 10).
- For zeros instead of NULLs, build a second list: `ISNULL([2024], 0) AS [2024], ...`.

## 4. Conditional Aggregation: the PIVOT Alternative

The same result as section 1, without `PIVOT`:

```sql
SELECT YEAR(ClaimDate) AS Yr,
       SUM(CASE WHEN Status = 'Approved' THEN Amount END) AS Approved,
       SUM(CASE WHEN Status = 'Pending'  THEN Amount END) AS Pending,
       SUM(CASE WHEN Status = 'Rejected' THEN Amount END) AS Rejected,
       SUM(CASE WHEN Status = 'Settled'  THEN Amount END) AS Settled,
       COUNT(*)                                           AS Claims,      -- extra aggregates are easy
       SUM(Amount)                                        AS YearTotal
FROM Claims
GROUP BY YEAR(ClaimDate)
ORDER BY Yr;
-- 2024  NULL      NULL       NULL      310000.00  2  310000.00
-- 2025  30000.00  135000.00  85000.00  45000.00   5  295000.00
```

(Add `ELSE 0` to get zeros instead of NULLs.)

| | `PIVOT` | Conditional aggregation |
| --- | --- | --- |
| Syntax | Compact, SQL Server specific | Longer, standard SQL (portable) |
| Aggregates per query | One | Any number, mixed (`SUM`, `COUNT`, `AVG`) |
| Spreading columns | One | Any conditions, ranges, multiple columns |
| Grouping columns | Implicit (every other column) | Explicit `GROUP BY` |
| Totals column / row | Extra work | Easy (`SUM(Amount)`, `ROLLUP`) |
| Performance | Same plan in most cases | Same |

Most experienced developers default to conditional aggregation and use `PIVOT` for quick, simple cases.

## 5. FOR JSON: Producing JSON (2016+)

Add `FOR JSON PATH` (you control the shape) or `FOR JSON AUTO` (shape follows the joins) to a query to get the result as one JSON string.

```sql
SELECT EmpId, Name, Salary
FROM Employees
WHERE DeptId = 1
ORDER BY EmpId
FOR JSON PATH;
```

```json
[{"EmpId":1,"Name":"Anita","Salary":150000.00},{"EmpId":2,"Name":"Rohit","Salary":90000.00},{"EmpId":3,"Name":"Amit","Salary":75000.00}]
```

**Shaping with dot-separated aliases (PATH mode)**

```sql
SELECT e.EmpId  AS [id],
       e.Name   AS [name],
       d.Name   AS [dept.name],      -- dots create nested objects
       d.City   AS [dept.city]
FROM Employees e
JOIN Departments d ON d.DeptId = e.DeptId
WHERE e.EmpId IN (1, 4)
ORDER BY e.EmpId
FOR JSON PATH;
```

```json
[
  {"id":1,"name":"Anita","dept":{"name":"IT","city":"Pune"}},
  {"id":4,"name":"Priya","dept":{"name":"HR","city":"Mumbai"}}
]
```

(SQL Server returns it on one line; formatted here for reading. SSMS may split long results across several rows in the grid; concatenate them or assign the result to an `NVARCHAR(MAX)` variable.)

**Options**

```sql
SELECT EmpId, Name, Email FROM Employees WHERE EmpId = 8 FOR JSON PATH;
-- [{"EmpId":8,"Name":"Sahil"}]                       NULL properties are omitted by default

SELECT EmpId, Name, Email FROM Employees WHERE EmpId = 8 FOR JSON PATH, INCLUDE_NULL_VALUES;
-- [{"EmpId":8,"Name":"Sahil","Email":null}]

SELECT EmpId, Name FROM Employees WHERE EmpId = 8 FOR JSON PATH, WITHOUT_ARRAY_WRAPPER;
-- {"EmpId":8,"Name":"Sahil"}                         single object, no [ ]

SELECT EmpId, Name FROM Employees WHERE EmpId IN (8, 9) ORDER BY EmpId FOR JSON PATH, ROOT('employees');
-- {"employees":[{"EmpId":8,"Name":"Sahil"},{"EmpId":9,"Name":"Pooja"}]}
```

**Nested arrays: a correlated `FOR JSON` subquery**

```sql
SELECT pt.PatientId AS id,
       pt.Name      AS name,
       (SELECT c.ClaimId AS claimId, c.Amount AS amount, c.Status AS status
        FROM Policies p
        JOIN Claims c ON c.PolicyId = p.PolicyId
        WHERE p.PatientId = pt.PatientId
        ORDER BY c.ClaimId
        FOR JSON PATH) AS claims
FROM Patients pt
WHERE pt.PatientId IN (101, 105)
ORDER BY pt.PatientId
FOR JSON PATH;
```

```json
[
  {"id":101,"name":"Ravi Kumar","claims":[
      {"claimId":1001,"amount":45000.00,"status":"Settled"},
      {"claimId":1002,"amount":120000.00,"status":"Pending"}]},
  {"id":105,"name":"Imran Khan"}
]
```

The inner `FOR JSON` output is inserted as JSON, not as an escaped string. Imran has no claims, so the subquery is NULL and the property is omitted.

**FOR JSON AUTO**

```sql
SELECT d.Name AS Dept, e.Name AS Emp
FROM Departments d
JOIN Employees e ON e.DeptId = d.DeptId
WHERE d.DeptId IN (3, 4)
ORDER BY d.DeptId, e.EmpId
FOR JSON AUTO;
-- [{"Dept":"Finance","e":[{"Emp":"Neha"},{"Emp":"Pooja"}]},
--  {"Dept":"Claims","e":[{"Emp":"Kabir"},{"Emp":"Meera"}]}]
```

AUTO nests child tables as arrays named after the **table alias** (`e`). Quick, but you have less control; PATH is preferred for APIs.

**Type mapping:** strings → JSON strings (escaped), numbers → numbers, `bit` → `true`/`false`, `date` → `"2025-05-10"`, `datetime2` → `"2025-05-10T00:00:00"`, NULL → omitted (or `null`). Binary values become Base64 strings.

**SQL Server 2022+** adds constructors: `JSON_OBJECT('id': EmpId, 'name': Name)` → `{"id":1,"name":"Anita"}` and `JSON_ARRAY(1, 'a', NULL)`.

## 6. OPENJSON: Parsing JSON into Rows

`OPENJSON` (2016+, database compatibility level 130+) is a table-valued function that shreds JSON text into rows.

**Default schema: key / value / type**

```sql
SELECT [key], [value], [type]
FROM OPENJSON(N'{"name":"Ravi","age":40,"vip":true,"tags":["opd"],"address":{"city":"Pune"},"email":null}');
```

```text
key      value            type
-------  ---------------  ----
name     Ravi             1     (string)
age      40               2     (number)
vip      true             3     (boolean)
tags     ["opd"]          4     (array)
address  {"city":"Pune"}  5     (object)
email    NULL             0     (null)
```

For an array, `key` is the index (`0`, `1`, ...).

**Explicit schema with WITH: the useful form**

```sql
DECLARE @json NVARCHAR(MAX) = N'[
  {"claimId":2001,"policyId":1,"hospitalId":4,"date":"2026-01-15","amount":22000.50,"tags":["opd","cashless"]},
  {"claimId":2002,"policyId":4,"hospitalId":1,"date":"2026-02-03","amount":9000}
]';

SELECT *
FROM OPENJSON(@json)
WITH (
    ClaimId    INT            '$.claimId',
    PolicyId   INT            '$.policyId',
    HospitalId INT            '$.hospitalId',
    ClaimDate  DATE           '$.date',
    Amount     DECIMAL(12,2)  '$.amount',
    Tags       NVARCHAR(MAX)  '$.tags' AS JSON      -- keep a nested array/object as JSON text
);
```

```text
ClaimId  PolicyId  HospitalId  ClaimDate   Amount    Tags
-------  --------  ----------  ----------  --------  -------------------
2001     1         4           2026-01-15  22000.50  ["opd","cashless"]
2002     4         1           2026-02-03  9000.00   NULL
```

Missing properties return NULL (lax mode). Columns typed `AS JSON` must be `NVARCHAR(MAX)`. If the path equals the column name, it can be omitted.

**Bulk insert from a JSON payload** (a common API pattern: the app sends one JSON parameter instead of many rows):

```sql
BEGIN TRAN;
INSERT INTO Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status)
SELECT ClaimId, PolicyId, HospitalId, ClaimDate, Amount, NULL, 'Pending'
FROM OPENJSON(@json)
WITH (ClaimId INT '$.claimId', PolicyId INT '$.policyId', HospitalId INT '$.hospitalId',
      ClaimDate DATE '$.date', Amount DECIMAL(12,2) '$.amount');
-- (2 rows affected)
ROLLBACK;     -- keep the sample data unchanged
```

**Shredding a JSON column per row:** `CROSS APPLY OPENJSON(t.JsonCol, '$.path')` (section 8). A second argument sets the starting path: `OPENJSON(@json, '$[0].tags')` returns the tags of the first claim.

## 7. JSON_VALUE, JSON_QUERY, JSON_MODIFY and ISJSON

SQL Server (before 2025) has **no separate JSON data type**: JSON is stored in `NVARCHAR` columns and validated with `ISJSON`. Azure SQL Database and SQL Server 2025 add a native `json` type; the functions below work with both.

```sql
CREATE TABLE #PatientPrefs (
    PatientId INT PRIMARY KEY,
    Prefs     NVARCHAR(MAX) NOT NULL CONSTRAINT CK_Prefs_IsJson CHECK (ISJSON(Prefs) = 1)
);
INSERT INTO #PatientPrefs VALUES
(101, N'{"language":"Marathi","contact":{"sms":true,"email":false},"hospitals":["City Care","Sunrise"]}'),
(102, N'{"language":"Hindi","contact":{"sms":false,"email":true},"hospitals":["Lifeline"]}'),
(104, N'{"language":"English","contact":{"sms":true,"email":true}}');
```

| Function | Returns | Use for |
| --- | --- | --- |
| `JSON_VALUE(json, path)` | Scalar as `NVARCHAR(4000)` | Strings, numbers, booleans |
| `JSON_QUERY(json, path)` | Object or array as JSON text | Nested objects/arrays |
| `JSON_MODIFY(json, path, value)` | Updated JSON text | Set, add, append, delete properties |
| `ISJSON(text)` | 1 valid, 0 invalid, NULL for NULL | Validation, CHECK constraints |
| `OPENJSON(json [, path])` | Rows | Shredding arrays/objects |
| `JSON_PATH_EXISTS(json, path)` (2022+) | 1 / 0 | Does the path exist? |

```sql
SELECT PatientId,
       JSON_VALUE(Prefs, '$.language')      AS Language,     -- Marathi / Hindi / English
       JSON_VALUE(Prefs, '$.contact.sms')   AS Sms,          -- 'true' / 'false' / 'true' (as text)
       JSON_VALUE(Prefs, '$.hospitals[0]')  AS FirstHosp,    -- City Care / Lifeline / NULL
       JSON_QUERY(Prefs, '$.hospitals')     AS Hospitals,    -- ["City Care","Sunrise"] / ["Lifeline"] / NULL
       JSON_VALUE(Prefs, '$.contact')       AS WrongFn       -- NULL: an object needs JSON_QUERY
FROM #PatientPrefs
ORDER BY PatientId;
```

**Path syntax:** `$` = root, `.name` = property, `[0]` = array index (zero-based), `."first name"` for keys with spaces.

**lax vs strict mode**

```sql
SELECT JSON_VALUE(Prefs, '$.hospitals[0]')        FROM #PatientPrefs WHERE PatientId = 104;   -- NULL (lax, default)
SELECT JSON_VALUE(Prefs, 'strict $.hospitals[0]') FROM #PatientPrefs WHERE PatientId = 104;
-- Msg 13608: Property cannot be found on the specified JSON path.
```

Lax returns NULL for missing paths or wrong types; strict raises an error. Use strict when a missing property indicates bad data.

**JSON_VALUE limits:** values longer than 4000 characters return NULL in lax mode (error in strict); use `OPENJSON ... WITH (col NVARCHAR(MAX))` for long values. Cast results for comparisons: `CAST(JSON_VALUE(j, '$.amount') AS DECIMAL(12,2))`.

**JSON_MODIFY**

```sql
UPDATE #PatientPrefs
SET Prefs = JSON_MODIFY(Prefs, '$.language', 'English')            -- update a value
WHERE PatientId = 102;

UPDATE #PatientPrefs
SET Prefs = JSON_MODIFY(Prefs, 'append $.hospitals', 'City Care')   -- append to array
WHERE PatientId = 102;
-- hospitals: ["Lifeline","City Care"]

UPDATE #PatientPrefs
SET Prefs = JSON_MODIFY(Prefs, '$.contact', JSON_QUERY(N'{"sms":false,"email":false}'))  -- replace object
WHERE PatientId = 104;

UPDATE #PatientPrefs
SET Prefs = JSON_MODIFY(Prefs, '$.language', NULL)                  -- NULL deletes the key (lax)
WHERE PatientId = 104;
```

Without `JSON_QUERY`, the object would be stored as an **escaped string** (`"{\"sms\":false...}"`). If the path does not exist, `JSON_MODIFY` adds it (lax mode). Nest calls to change several properties: `JSON_MODIFY(JSON_MODIFY(j, '$.a', 1), '$.b', 2)`.

**ISJSON**

```sql
SELECT ISJSON(N'{"a":1}') AS A,   -- 1
       ISJSON(N'abc')     AS B,   -- 0
       ISJSON(NULL)       AS C;   -- NULL
-- 2022+: ISJSON(x, OBJECT | ARRAY | SCALAR | VALUE) checks the JSON type too
```

## 8. Querying and Indexing JSON Columns

**Rows from arrays inside a column**

```sql
SELECT p.PatientId, h.value AS Hospital
FROM #PatientPrefs p
CROSS APPLY OPENJSON(p.Prefs, '$.hospitals') AS h
ORDER BY p.PatientId, h.[key];
-- 101 City Care | 101 Sunrise | 102 Lifeline | 102 City Care      (after the append above)
-- 104 has no hospitals array: dropped by CROSS APPLY (OUTER APPLY keeps it with NULL)
```

**Filtering on a property and indexing it**

`WHERE JSON_VALUE(Prefs, '$.language') = 'Hindi'` must parse every row's JSON. Expose the property as a **computed column** and index it:

```sql
ALTER TABLE #PatientPrefs
    ADD Language AS JSON_VALUE(Prefs, '$.language');      -- non-persisted is fine; JSON_VALUE is deterministic

CREATE INDEX IX_PatientPrefs_Language ON #PatientPrefs (Language);

SELECT PatientId FROM #PatientPrefs WHERE Language = 'Marathi';        -- 101, can seek on the index
SELECT PatientId FROM #PatientPrefs
WHERE JSON_VALUE(Prefs, '$.language') = 'Marathi';                     -- optimizer can match the same index

DROP TABLE #PatientPrefs;
```

The computed column is typed `NVARCHAR(4000)` (8,000 bytes), so `CREATE INDEX` succeeds with a warning about the 1,700-byte maximum key length; for a narrower key use `CAST(JSON_VALUE(...) AS NVARCHAR(50))` and query the column by name. For full-text search inside JSON, use a full-text index on the `NVARCHAR` column.

**Storing JSON: guidelines**

| Do | Avoid |
| --- | --- |
| `NVARCHAR(MAX)` + `CHECK (ISJSON(col) = 1)` | `VARCHAR` if the data can contain non-ASCII text |
| Store flexible, rarely-filtered attributes (preferences, payloads, audit snapshots) | Storing core relational data (keys, amounts you join or sum) as JSON |
| Computed columns + indexes for properties you filter on | Filtering on `JSON_VALUE` over large tables without an index |
| Native `json` type where available (Azure SQL, SQL Server 2025) | Relying on property order inside JSON |

## 9. FOR XML PATH

XML support predates JSON and works the same way: `FOR XML` produces XML; the `xml` type and its methods parse it.

```sql
SELECT EmpId AS [@id],          -- @ = attribute
       Name,                    -- element
       Salary
FROM Employees
WHERE DeptId = 3
ORDER BY EmpId
FOR XML PATH('Employee'), ROOT('Employees');
```

```xml
<Employees>
  <Employee id="5"><Name>Neha</Name><Salary>82000.00</Salary></Employee>
  <Employee id="9"><Name>Pooja</Name><Salary>82000.00</Salary></Employee>
</Employees>
```

| Mode | Shape |
| --- | --- |
| `FOR XML RAW` | One `<row>` element per row, columns as attributes |
| `FOR XML AUTO` | Elements named after tables, nested by joins |
| `FOR XML PATH('x')` | You control names, attributes (`@`) and nesting (`a/b`) |
| `FOR XML EXPLICIT` | Old, verbose universal-table format; avoid |

Options: `ELEMENTS` (columns as elements in RAW/AUTO), `XSINIL` (emit NULLs as `xsi:nil`), `ROOT('name')`, `TYPE` (return the `xml` type instead of text).

## 10. The FOR XML PATH String Concatenation Trick (pre-2017)

Before `STRING_AGG`, this was the standard way to build comma-separated lists. You will still meet it in older code.

```sql
SELECT d.Name AS Dept,
       STUFF(
           (SELECT ', ' + e.Name
            FROM Employees e
            WHERE e.DeptId = d.DeptId
            ORDER BY e.Name
            FOR XML PATH(''), TYPE                 -- PATH('') = no wrapper element
           ).value('.', 'VARCHAR(MAX)'),           -- turn XML back into plain text (un-escapes &amp;)
           1, 2, '')                               -- remove the leading ', '
       AS Members
FROM Departments d
ORDER BY d.DeptId;
```

```text
Dept     Members
-------  ------------------
IT       Amit, Anita, Rohit
HR       Priya
Finance  Neha, Pooja
Claims   Kabir, Meera
Legal    NULL
```

**How it works:** the subquery concatenates `', Amit, Anita, Rohit'` as an XML text node; `.value('.', ...)` extracts it as a string; `STUFF(s, 1, 2, '')` deletes the first two characters. Without `, TYPE` and `.value`, characters like `&` and `<` come out as `&amp;` and `&lt;`.

**Modern equivalent (2017+):**

```sql
SELECT d.Name, STRING_AGG(e.Name, ', ') WITHIN GROUP (ORDER BY e.Name) AS Members
FROM Departments d
LEFT JOIN Employees e ON e.DeptId = d.DeptId
GROUP BY d.DeptId, d.Name
ORDER BY d.DeptId;
```

## 11. The XML Data Type: .value(), .nodes(), .query(), .exist()

The `xml` type stores validated XML (up to 2 GB) and exposes XQuery methods.

```sql
DECLARE @x XML = N'
<claims>
  <claim id="1001" status="Settled"><amount>45000</amount></claim>
  <claim id="1002" status="Pending"><amount>120000</amount></claim>
</claims>';

-- Single value: path must return one node, hence (...)[1]
SELECT @x.value('(/claims/claim/@id)[1]', 'INT') AS FirstId;          -- 1001

-- Shred into rows: .nodes() returns one row per matching node
SELECT c.value('@id',              'INT')           AS ClaimId,
       c.value('@status',          'VARCHAR(10)')   AS Status,
       c.value('(amount/text())[1]', 'DECIMAL(12,2)') AS Amount
FROM @x.nodes('/claims/claim') AS t(c);
-- 1001  Settled   45000.00
-- 1002  Pending  120000.00

-- Test existence: 1 / 0
SELECT @x.exist('/claims/claim[@status="Pending"]') AS HasPending;     -- 1

-- Return an XML fragment
SELECT @x.query('/claims/claim[@id="1002"]');
-- <claim id="1002" status="Pending"><amount>120000</amount></claim>

-- Change XML in place (XML DML)
SET @x.modify('replace value of (/claims/claim[@id="1002"]/@status)[1] with "Approved"');
```

| Method | Returns | Use |
| --- | --- | --- |
| `.value(xpath, sqltype)` | Scalar SQL value | Read one attribute/element |
| `.nodes(xpath)` | Rowset (use with `CROSS APPLY` on a column) | Shred repeating elements into rows |
| `.query(xquery)` | `xml` | Extract a fragment |
| `.exist(xpath)` | `bit` | Filter rows (`WHERE col.exist(...) = 1`) |
| `.modify(xml_dml)` | — (used in `SET`/`UPDATE`) | Insert, replace, delete nodes |

On a table column: `FROM T CROSS APPLY T.XmlCol.nodes('/claims/claim') AS n(c)`. XML methods are case-sensitive, and `(amount/text())[1]` is faster than `(amount)[1]`. Large XML columns can be indexed with **primary and secondary XML indexes** (or selective XML indexes).

**JSON vs XML in SQL Server**

| | JSON | XML |
| --- | --- | --- |
| Storage | `NVARCHAR` (native `json` in Azure SQL / 2025) | Native `xml` type |
| Produce | `FOR JSON PATH/AUTO` | `FOR XML PATH/RAW/AUTO/EXPLICIT` |
| Parse | `OPENJSON`, `JSON_VALUE`, `JSON_QUERY` | `.nodes()`, `.value()`, `.query()` |
| Modify | `JSON_MODIFY` | `.modify()` |
| Validation | `ISJSON` | Well-formed by type; XML schema collections |
| Indexing | Computed column + index | XML indexes |
| Typical today | Web APIs, app payloads | Legacy integrations, SOAP, config, string tricks |

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `PIVOT` needs one aggregate, one spreading column and a hard-coded `IN` list; every other source column becomes a grouping column, so pivot from a narrow derived table.
- `UNPIVOT` drops NULLs and needs identical column types; `CROSS APPLY (VALUES ...)` is a more flexible alternative.
- Dynamic PIVOT: build the column list with `STRING_AGG(QUOTENAME(...))`, run with `sp_executesql`, pass values as parameters.
- Conditional aggregation does everything PIVOT does, plus multiple aggregates and totals, and is portable.
- `FOR JSON PATH` shapes output with dotted aliases; NULLs are omitted unless `INCLUDE_NULL_VALUES`; `WITHOUT_ARRAY_WRAPPER` and `ROOT` change the outer shape.
- `OPENJSON ... WITH (...)` turns JSON into typed rows; use `AS JSON` for nested parts.
- `JSON_VALUE` for scalars, `JSON_QUERY` for objects/arrays; lax mode returns NULL, strict raises errors.
- `JSON_MODIFY` updates, appends and deletes (value NULL); wrap JSON values in `JSON_QUERY`.
- Store JSON in `NVARCHAR(MAX)` with `CHECK (ISJSON(col) = 1)`; index properties via computed columns.
- `FOR XML PATH('')` + `STUFF` was the pre-2017 `STRING_AGG`; use `, TYPE).value(...)` to avoid entity escaping.
- `xml` type methods: `.value()`, `.nodes()`, `.query()`, `.exist()`, `.modify()`.

**Cheat sheet**

```sql
-- PIVOT / UNPIVOT
SELECT Yr, [Pending], [Settled]
FROM (SELECT YEAR(ClaimDate) AS Yr, Status, Amount FROM Claims) s
PIVOT (SUM(Amount) FOR Status IN ([Pending], [Settled])) p;

SELECT Yr, Status, Total FROM pvt
UNPIVOT (Total FOR Status IN ([Pending], [Settled])) u;

CROSS APPLY (VALUES ('Amount', c.Amount), ('Approved', c.ApprovedAmount)) v(Kind, Val)

-- Dynamic column list
SELECT @cols = STRING_AGG(QUOTENAME(Status), ',') FROM (SELECT DISTINCT Status FROM Claims) s;
EXEC sp_executesql @sql;

-- JSON out
... FOR JSON PATH [, ROOT('x')] [, INCLUDE_NULL_VALUES] [, WITHOUT_ARRAY_WRAPPER];
SELECT d.Name AS [dept.name] ... FOR JSON PATH;           -- nesting

-- JSON in
SELECT * FROM OPENJSON(@j) WITH (Id INT '$.id', Tags NVARCHAR(MAX) '$.tags' AS JSON);
JSON_VALUE(j, '$.a.b')   JSON_QUERY(j, '$.arr')   JSON_MODIFY(j, 'append $.arr', 'x')
ISJSON(j)   JSON_VALUE(j, 'strict $.a')
ALTER TABLE T ADD Lang AS JSON_VALUE(Doc, '$.language');  CREATE INDEX IX ON T (Lang);

-- XML
... FOR XML PATH('Row'), ROOT('Rows');
STUFF((SELECT ',' + Name FROM ... FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 1, '')
@x.value('(/a/b/@id)[1]', 'INT')   FROM @x.nodes('/a/b') t(c)   @x.exist('/a[@k="v"]')
```

**Checklist**

- [ ] Pivot claim amounts by year and status, and explain the grouping-column rule
- [ ] Explain why pivoting `FROM Claims` directly returns 7 rows
- [ ] Unpivot with UNPIVOT and with CROSS APPLY (VALUES ...) and compare NULL handling
- [ ] Write a dynamic PIVOT using STRING_AGG, QUOTENAME and sp_executesql
- [ ] Produce nested JSON with dotted aliases and a FOR JSON subquery
- [ ] Parse a JSON array into typed rows with OPENJSON ... WITH
- [ ] Use JSON_VALUE vs JSON_QUERY correctly, and lax vs strict
- [ ] Update JSON with JSON_MODIFY (set, append, delete)
- [ ] Index a JSON property with a computed column
- [ ] Concatenate strings with STUFF + FOR XML PATH and shred XML with .nodes()

**Interview questions (short answers)**

1. **What does PIVOT do?** Turns unique values of one column into columns, aggregating another column into each cell.
2. **Why does my PIVOT return too many rows?** Every source column not used in the PIVOT becomes a grouping column; select only the needed columns in a derived table.
3. **How do you pivot when column values are unknown?** Dynamic SQL: build the IN list with STRING_AGG/QUOTENAME and run it with sp_executesql.
4. **Why use QUOTENAME in dynamic SQL?** It brackets and escapes identifiers, preventing SQL injection through column names.
5. **What is the alternative to PIVOT?** Conditional aggregation: `SUM(CASE WHEN Status = 'X' THEN Amount END)` with GROUP BY.
6. **What does UNPIVOT do with NULLs?** Drops them; use CROSS APPLY (VALUES ...) to keep them.
7. **FOR JSON PATH vs AUTO?** PATH lets you control structure with aliases; AUTO nests automatically based on table order in joins.
8. **How are NULLs handled in FOR JSON?** Omitted by default; add INCLUDE_NULL_VALUES to output `null`.
9. **JSON_VALUE vs JSON_QUERY?** JSON_VALUE returns a scalar; JSON_QUERY returns an object or array as JSON text.
10. **What is lax vs strict mode?** Lax (default) returns NULL for missing paths; strict raises an error.
11. **How do you store JSON in SQL Server?** In NVARCHAR(MAX) with a CHECK (ISJSON(col) = 1) constraint (native json type in Azure SQL and SQL Server 2025).
12. **How do you index a JSON property?** Add a computed column with JSON_VALUE and create an index on it.
13. **What does OPENJSON do?** Converts JSON text into rows, either key/value/type or typed columns via a WITH clause.
14. **How did we concatenate strings before STRING_AGG?** `STUFF((SELECT ', ' + col ... FOR XML PATH(''), TYPE).value('.', 'NVARCHAR(MAX)'), 1, 2, '')`.
15. **Which XML methods shred XML into rows?** `.nodes()` to get one row per node, with `.value()` to read each attribute or element.
