# Data Types

Every column, variable and parameter in SQL Server has a data type that fixes what values it can hold, how much space it takes and how it compares and sorts. This page covers exact and approximate numerics, strings and Unicode, date and time types, BIT, UNIQUEIDENTIFIER, binary data, JSON, and the implicit conversion traps that hurt performance.

## 1. Exact Numerics: Integers

Integer types store whole numbers exactly. Pick the smallest one that safely covers the range you need.

| Type | Storage | Range |
| --- | --- | --- |
| `TINYINT` | 1 byte | 0 to 255 (no negatives) |
| `SMALLINT` | 2 bytes | -32,768 to 32,767 |
| `INT` | 4 bytes | -2,147,483,648 to 2,147,483,647 (about ±2.1 billion) |
| `BIGINT` | 8 bytes | about ±9.2 quintillion (±9.2 × 10^18) |

```sql
DECLARE @t TINYINT = 255;
SET @t = @t + 1;            -- ERROR: Arithmetic overflow error for data type tinyint

DECLARE @i INT = 2147483647;
SELECT @i + 1;              -- ERROR: Arithmetic overflow (INT + INT stays INT)
SELECT CAST(@i AS BIGINT) + 1;   -- 2147483648
```

**Integer division truncates.** `INT / INT` returns an `INT`, which surprises almost everyone once.

```sql
SELECT 7 / 2;          -- 3      (integer division)
SELECT 7 / 2.0;        -- 3.500000
SELECT 7 % 2;          -- 1      (modulo)
SELECT CAST(7 AS DECIMAL(5,2)) / 2;   -- 3.500000

-- Real example: share of employees in IT (3 of 9)
SELECT 3 / 9 * 100;                -- 0   (3/9 = 0 first)
SELECT 3 * 100.0 / 9;              -- 33.333333
```

`INT` is the normal choice for keys and counts. Use `BIGINT` for identity columns on tables that may exceed 2 billion rows (logs, events, audit). `TINYINT` suits small lookup codes.

## 2. Exact Numerics: DECIMAL, NUMERIC and MONEY

### DECIMAL(p, s)

`DECIMAL` and `NUMERIC` are **identical** in SQL Server. They store exact fixed-point numbers.

- **Precision (p):** total number of digits, 1 to 38 (default 18).
- **Scale (s):** digits to the right of the decimal point, 0 to p (default 0).
- Digits to the left = p - s.

`Employees.Salary` is `DECIMAL(10,2)`: up to 8 digits before the point and 2 after, so max 99,999,999.99.

```sql
DECLARE @a DECIMAL(5,2) = 123.456;    -- stored as 123.46 (rounded to scale 2)
SELECT @a;                             -- 123.46

DECLARE @b DECIMAL(5,2) = 1234.5;     -- ERROR: Arithmetic overflow (only 3 digits allowed left of point)

DECLARE @c DECIMAL = 12.7;            -- DECIMAL(18,0)!
SELECT @c;                             -- 13  (scale 0 rounds away the fraction)
```

Always write the precision and scale explicitly; `DECIMAL` alone means `DECIMAL(18,0)`.

**Storage depends on precision**

| Precision | Bytes |
| --- | --- |
| 1 to 9 | 5 |
| 10 to 19 | 9 |
| 20 to 28 | 13 |
| 29 to 38 | 17 |

So `DECIMAL(10,2)` and `DECIMAL(19,4)` both take 9 bytes; going from 9 to 10 digits costs 4 extra bytes per row.

### MONEY and SMALLMONEY

| Type | Storage | Range / scale |
| --- | --- | --- |
| `SMALLMONEY` | 4 bytes | ±214,748.3647, 4 decimal places |
| `MONEY` | 8 bytes | ±922 trillion, 4 decimal places |

`MONEY` is fast but has a fixed scale of 4, which causes **precision loss in division and multiplication** of money by money. Most teams prefer `DECIMAL(19,4)` or `DECIMAL(12,2)` (like the `Claims.Amount` column).

```sql
DECLARE @m1 MONEY = 100, @m2 MONEY = 339, @m3 MONEY = 10000;
SELECT @m1 / @m2 * @m3;                                   -- 2949.0000  (100/339 cut to 4 dp: 0.2949)

DECLARE @d1 DECIMAL(19,4) = 100, @d2 DECIMAL(19,4) = 339, @d3 DECIMAL(19,4) = 10000;
SELECT @d1 / @d2 * @d3;                                   -- about 2949.8525 (keeps the precision)
```

## 3. Approximate Numerics: FLOAT and REAL

`FLOAT` and `REAL` store IEEE 754 binary floating-point numbers. They have a huge range but **cannot represent most decimal fractions exactly** (0.1 is a repeating fraction in binary).

| Type | Storage | Precision |
| --- | --- | --- |
| `REAL` (= `FLOAT(24)`) | 4 bytes | about 7 digits |
| `FLOAT` (= `FLOAT(53)`) | 8 bytes | about 15 digits |

```sql
DECLARE @f FLOAT = 0.1;
SELECT @f + 0.2;                         -- 0.3 in SSMS grid, but stored as 0.30000000000000004
SELECT IIF(@f + 0.2 = 0.3, 'equal', 'not equal');   -- not equal

DECLARE @d DECIMAL(5,2) = 0.1;
SELECT IIF(@d + 0.2 = 0.3, 'equal', 'not equal');   -- equal

-- Summing floats drifts
DECLARE @sum FLOAT = 0, @n INT = 0;
WHILE @n < 10 BEGIN SET @sum += 0.1; SET @n += 1; END;
SELECT @sum, IIF(@sum = 1, 'yes', 'no');   -- 0.9999999999999999 (may display as 1), no
```

**Rules**

- Never use `FLOAT`/`REAL` for money, quantities or anything you compare with `=`.
- Use them for scientific or measured values (sensor readings, coordinates, ML scores) where tiny errors do not matter.
- If you must compare floats, compare with a tolerance: `ABS(a - b) < 0.000001`.

## 4. Character Strings

### CHAR, VARCHAR, NCHAR, NVARCHAR

| Type | Fixed / variable | Encoding | Max length | Storage |
| --- | --- | --- | --- | --- |
| `CHAR(n)` | Fixed | Non-Unicode (code page of collation) | 8,000 | n bytes, always (padded with spaces) |
| `VARCHAR(n)` | Variable | Non-Unicode | 8,000 | actual bytes + 2 |
| `VARCHAR(MAX)` | Variable | Non-Unicode | 2 GB | actual bytes + 2 |
| `NCHAR(n)` | Fixed | Unicode (UTF-16) | 4,000 | 2n bytes |
| `NVARCHAR(n)` | Variable | Unicode (UTF-16) | 4,000 | 2 × chars + 2 |
| `NVARCHAR(MAX)` | Variable | Unicode | 2 GB | 2 × chars + 2 |

`n` is a count of **bytes** for `CHAR`/`VARCHAR` and **byte-pairs** for `NCHAR`/`NVARCHAR` (not always "characters", especially with UTF-8 or supplementary characters).

**CHAR vs VARCHAR**

| | CHAR(n) | VARCHAR(n) |
| --- | --- | --- |
| Length | Always n, padded with trailing spaces | Only what you store |
| Best for | Truly fixed-length codes: `Gender CHAR(1)`, country code `CHAR(2)` | Names, emails, descriptions |
| Overhead | None | 2 bytes length prefix |
| Updates | Never changes row size | Growing a value can cause page splits |

```sql
DECLARE @c CHAR(10) = 'Pune', @v VARCHAR(10) = 'Pune';
SELECT DATALENGTH(@c), DATALENGTH(@v);   -- 10, 4
SELECT LEN(@c);                          -- 4  (LEN ignores trailing spaces)
SELECT IIF(@c = @v, 'equal', 'diff');    -- equal (trailing spaces ignored in = comparison)
```

**Truncation:** assigning a longer string to a variable silently truncates. Inserting into a column raises an error.

```sql
DECLARE @s VARCHAR(3) = 'Mumbai';
SELECT @s;                                -- Mum  (silent truncation!)

INSERT INTO dbo.Departments (DeptId, Name, City)
VALUES (6, 'Operations', REPLICATE('x', 60));
-- ERROR 2628 (2019+): String or binary data would be truncated in table 'dbo.Departments', column 'City'.
```

Declaring `VARCHAR` with no length means `VARCHAR(1)` in a declaration and `VARCHAR(30)` in `CAST`. Always state the length.

```sql
DECLARE @x VARCHAR = 'Hello';
SELECT @x;                                -- H
```

### Unicode, the N prefix, and MAX

- `VARCHAR` with a Latin collation can only store characters from one code page (roughly Western European). Hindi, Chinese, emoji become `?`.
- `NVARCHAR` stores UTF-16 and can hold any language.
- **String literals for N columns need the `N` prefix**, otherwise the literal is first converted to the code page and data is lost.

```sql
DECLARE @t TABLE (V VARCHAR(20), N NVARCHAR(20));
INSERT INTO @t VALUES ('नमस्ते', N'नमस्ते');
SELECT * FROM @t;
-- V        N
-- ??????   नमस्ते

DECLARE @n NVARCHAR(20) = 'नमस्ते';       -- no N prefix
SELECT @n;                                  -- ??????  (lost before assignment)
```

**`MAX` types** (`VARCHAR(MAX)`, `NVARCHAR(MAX)`, `VARBINARY(MAX)`) hold up to 2 GB. Values up to 8,000 bytes stay in the row; larger ones move off-row. Use `MAX` only when values can really exceed 8,000 bytes: `MAX` columns cannot be index key columns and can make memory grants and plans worse. The old `TEXT`, `NTEXT` and `IMAGE` types are deprecated.

**UTF-8 (SQL Server 2019+):** with a `_UTF8` collation (for example `Latin1_General_100_CI_AS_SC_UTF8`), `VARCHAR` stores UTF-8 Unicode. This saves space for mostly-English text but needs care with lengths (a character can take 1 to 4 bytes).

### Collation basics

A **collation** controls sorting and comparison rules for strings: case sensitivity (CI/CS), accent sensitivity (AI/AS), and the code page for non-Unicode data. It is set at instance, database, column or expression level.

```sql
SELECT DATABASEPROPERTYEX(DB_NAME(), 'Collation');   -- e.g. SQL_Latin1_General_CP1_CI_AS

SELECT Name FROM dbo.Employees WHERE Name = 'ROHIT';                              -- Rohit (CI)
SELECT Name FROM dbo.Employees WHERE Name = 'ROHIT' COLLATE Latin1_General_CS_AS; -- no rows (CS)
```

Comparing columns with different collations raises "Cannot resolve the collation conflict"; fix with an explicit `COLLATE`. Temp tables use the `tempdb` collation, a classic source of this error when your database collation differs from the server's: declare temp table string columns with `COLLATE DATABASE_DEFAULT`.

## 5. Date and Time Types

| Type | Storage | Range | Accuracy | Use |
| --- | --- | --- | --- | --- |
| `DATE` | 3 bytes | 0001-01-01 to 9999-12-31 | 1 day | Birth dates, hire dates |
| `TIME(n)` | 3 to 5 bytes | 00:00:00 to 23:59:59.9999999 | 100 ns | Time of day only |
| `SMALLDATETIME` | 4 bytes | 1900-01-01 to 2079-06-06 | 1 minute | Legacy |
| `DATETIME` | 8 bytes | 1753-01-01 to 9999-12-31 | ~3.33 ms (rounded to .000, .003, .007) | Legacy, very common |
| `DATETIME2(n)` | 6 to 8 bytes | 0001-01-01 to 9999-12-31 | 100 ns (n = 0..7, default 7) | **New code** |
| `DATETIMEOFFSET(n)` | 8 to 10 bytes | same as DATETIME2 | 100 ns + time zone offset | Times across time zones |

`n` is fractional-second precision: `DATETIME2(0)` = whole seconds (6 bytes), `DATETIME2(3)` = milliseconds (7 bytes), `DATETIME2(7)` = 100 ns (8 bytes).

### DATETIME vs DATETIME2

| | DATETIME | DATETIME2 |
| --- | --- | --- |
| Range | 1753 onwards | Year 1 onwards |
| Precision | 1/300 second, odd rounding | Up to 100 ns, you choose |
| Storage | 8 bytes | 6 to 8 bytes |
| ANSI/ISO compliant | No | Yes |
| Arithmetic `date + 1` | Allowed (adds a day) | Not allowed, use `DATEADD` |
| `GETDATE()` returns | DATETIME | use `SYSDATETIME()` |

```sql
SELECT CAST('2025-05-10 23:59:59.999' AS DATETIME);      -- 2025-05-11 00:00:00.000  (rounded up!)
SELECT CAST('2025-05-10 23:59:59.999' AS DATETIME2(3));  -- 2025-05-10 23:59:59.999
```

That rounding is why `WHERE ClaimDate <= '2025-05-10 23:59:59.999'` is a bug on `DATETIME` columns. The safe pattern for any date range is **half-open**: `>= start AND < next day`.

```sql
-- Claims raised in 2025 (works for DATE, DATETIME and DATETIME2 columns)
SELECT ClaimId, ClaimDate
FROM dbo.Claims
WHERE ClaimDate >= '2025-01-01' AND ClaimDate < '2026-01-01'
ORDER BY ClaimDate;
-- 1001  2025-05-10
-- 1003  2025-07-15
-- 1002  2025-09-02
-- 1007  2025-11-05
-- 1004  2025-12-01
```

### DATETIMEOFFSET

Stores the local time **plus** its offset from UTC, so the instant is unambiguous.

```sql
DECLARE @o DATETIMEOFFSET(0) = '2025-11-05 10:30:00 +05:30';
SELECT @o;                                       -- 2025-11-05 10:30:00 +05:30
SELECT SWITCHOFFSET(@o, '+00:00');               -- 2025-11-05 05:00:00 +00:00
SELECT @o AT TIME ZONE 'UTC';                    -- 2025-11-05 05:00:00 +00:00  (2016+)
SELECT SYSDATETIMEOFFSET();                      -- now, with server offset
```

A common design: store `DATETIME2` in UTC (`SYSUTCDATETIME()`) and convert in the application, or store `DATETIMEOFFSET` when the original local offset matters.

**Literal formats:** use `'YYYYMMDD'` or `'YYYY-MM-DDThh:mm:ss'`; these are safe under any language/`DATEFORMAT` setting. `'2025-05-10'` is safe for `DATE`/`DATETIME2` but can be read as year-day-month for `DATETIME` under some languages (e.g. British). `'10/05/2025'` is ambiguous everywhere.

## 6. BIT, UNIQUEIDENTIFIER and Binary Types

### BIT

Stores `0`, `1` or `NULL`. Up to 8 `BIT` columns in a table share 1 byte. The strings `'TRUE'` and `'FALSE'` convert to 1 and 0; any non-zero number converts to 1.

```sql
DECLARE @b BIT = 5;           SELECT @b;     -- 1
DECLARE @c BIT = 'false';     SELECT @c;     -- 0
-- There is no BOOLEAN type for columns; WHERE IsActive = 1 (not WHERE IsActive)
```

### UNIQUEIDENTIFIER (GUID)

A 16-byte globally unique value, e.g. `6F9619FF-8B86-D011-B42D-00C04FC964FF`.

```sql
SELECT NEWID();                                -- random GUID each call

CREATE TABLE #Docs (
    DocId UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
    Title VARCHAR(50)
);
```

| | INT IDENTITY | GUID (NEWID) | GUID (NEWSEQUENTIALID) |
| --- | --- | --- | --- |
| Size | 4 bytes | 16 bytes | 16 bytes |
| Unique across servers | No | Yes | Yes (per machine sequence) |
| Generated by app | No | Yes | No (DEFAULT only) |
| Clustered index fragmentation | None (ever-increasing) | **High** (random inserts, page splits) | Low |

Use GUIDs when keys must be generated outside the database or merged across systems; avoid a random `NEWID()` as a **clustered** key on large, insert-heavy tables.

### BINARY and VARBINARY

Raw bytes: `BINARY(n)` fixed (max 8,000), `VARBINARY(n)` variable (max 8,000), `VARBINARY(MAX)` up to 2 GB. Used for hashes, encrypted values, small files.

```sql
SELECT HASHBYTES('SHA2_256', 'rohit@example.com');   -- 0x... (32 bytes)
SELECT CAST('AB' AS VARBINARY(10));                  -- 0x4142
```

For large documents prefer storing files in blob storage (or FILESTREAM) and keep the path in the database.

### Other types worth knowing

- `XML`: typed/untyped XML with XQuery methods (`.value()`, `.query()`, `.nodes()`).
- `SQL_VARIANT`: holds values of different base types; rarely a good idea.
- `HIERARCHYID`: tree positions (org charts).
- `GEOGRAPHY` / `GEOMETRY`: spatial data.
- `ROWVERSION` (formerly `TIMESTAMP`): an 8-byte, database-wide, auto-incrementing number changed on every row update, used for optimistic concurrency. It has **nothing to do with date/time**.

## 7. JSON

Before 2025, SQL Server had **no JSON type**: JSON is stored in `NVARCHAR(MAX)` and handled with functions (SQL Server 2016+).

```sql
DECLARE @j NVARCHAR(MAX) = N'{"policy":"POL-1001","sum":500000,"riders":["OPD","Dental"]}';

SELECT ISJSON(@j);                              -- 1
SELECT JSON_VALUE(@j, '$.policy');              -- POL-1001   (scalar)
SELECT JSON_QUERY(@j, '$.riders');              -- ["OPD","Dental"]   (object/array)
SELECT value FROM OPENJSON(@j, '$.riders');     -- OPD, Dental (2 rows)

SELECT TOP (2) EmpId, Name FROM dbo.Employees ORDER BY EmpId FOR JSON PATH;
-- [{"EmpId":1,"Name":"Anita"},{"EmpId":2,"Name":"Rohit"}]
```

A `CHECK (ISJSON(Col) = 1)` constraint keeps the column valid.

**Native `json` type:** available in **Azure SQL Database / Managed Instance** and **SQL Server 2025**. It stores JSON in an optimised binary format, validates on insert, and works with the same `JSON_VALUE`/`OPENJSON` functions, plus newer ones such as `JSON_OBJECTAGG`/`JSON_ARRAYAGG`.

```sql
-- Azure SQL / SQL Server 2025+
CREATE TABLE #PolicyDocs (PolicyId INT, Doc JSON);
```

## 8. Storage Sizes at a Glance

| Type | Bytes |
| --- | --- |
| BIT | 1 per 8 columns |
| TINYINT | 1 |
| SMALLINT | 2 |
| INT | 4 |
| BIGINT | 8 |
| DECIMAL(p,s) | 5 / 9 / 13 / 17 (by precision) |
| SMALLMONEY / MONEY | 4 / 8 |
| REAL / FLOAT | 4 / 8 |
| DATE | 3 |
| TIME(n) | 3 to 5 |
| SMALLDATETIME | 4 |
| DATETIME | 8 |
| DATETIME2(n) | 6 to 8 |
| DATETIMEOFFSET(n) | 8 to 10 |
| CHAR(n) / NCHAR(n) | n / 2n |
| VARCHAR(n) / NVARCHAR(n) | data + 2 / 2 × chars + 2 |
| UNIQUEIDENTIFIER | 16 |
| ROWVERSION | 8 |

Row size matters: a data page is 8 KB, so smaller rows mean more rows per page, fewer reads and smaller indexes. Every index key copies those bytes again.

## 9. Choosing the Right Type

| Data | Good choice | Avoid |
| --- | --- | --- |
| Surrogate key | `INT IDENTITY` (or `BIGINT` for huge tables) | Random GUID as clustered key |
| Money | `DECIMAL(12,2)` / `DECIMAL(19,4)` | `FLOAT`, often `MONEY` |
| Percent / rate | `DECIMAL(5,2)` or `DECIMAL(9,6)` | `FLOAT` |
| Person name, email | `NVARCHAR(100)` (or `VARCHAR` if guaranteed ASCII) | `CHAR(100)`, `NVARCHAR(MAX)` |
| Fixed code | `CHAR(1)`, `CHAR(2)`, `CHAR(3)` | `VARCHAR(1)` (2-byte overhead) |
| Phone number, PIN code | `VARCHAR(15)` (keeps leading zeros and +) | `INT`/`BIGINT` |
| Date of birth | `DATE` | `DATETIME`, strings |
| Event timestamp | `DATETIME2(3)` in UTC or `DATETIMEOFFSET` | `DATETIME`, `VARCHAR` |
| Yes/no flag | `BIT NOT NULL DEFAULT 0` | `CHAR(1)` 'Y'/'N', `INT` |
| Measurement, science | `FLOAT` | `DECIMAL` with huge precision |
| JSON document | `json` (2025/Azure) or `NVARCHAR(MAX)` + `ISJSON` check | `VARCHAR(8000)` |

**Rules of thumb**

- Use the smallest type that will *safely* hold all future values.
- Store data as what it is: dates as date types, numbers as numbers. Never store dates or numbers in strings.
- Use the **same type** for a column and every column that references it (FK) or joins to it.
- Match parameter types in application code to column types (see next section).

## 10. Implicit Conversion Pitfalls

When two values of different types meet, SQL Server converts the one with **lower data type precedence** to the higher one. Partial precedence list (high to low):

`DATETIMEOFFSET > DATETIME2 > DATETIME > SMALLDATETIME > DATE > TIME > FLOAT > REAL > DECIMAL > MONEY > SMALLMONEY > BIGINT > INT > SMALLINT > TINYINT > BIT > NVARCHAR > NCHAR > VARCHAR > CHAR > VARBINARY > BINARY`

**Pitfall 1: index scans from a type mismatch.** If a `VARCHAR` column is compared to an `NVARCHAR` value, the **column** gets converted (NVARCHAR wins) on every row, which can turn an index seek into a scan (with SQL collations; Windows collations can still seek with a range but cost more). This happens constantly with .NET, where `string` parameters default to `NVARCHAR`.

```sql
-- Employees.Email is VARCHAR(100). Assume an index on Email.
DECLARE @e NVARCHAR(100) = N'rohit@example.com';
SELECT EmpId FROM dbo.Employees WHERE Email = @e;
-- Plan warning: CONVERT_IMPLICIT(nvarchar(100),[Email]) ... may affect "SeekPlan"

DECLARE @e2 VARCHAR(100) = 'rohit@example.com';
SELECT EmpId FROM dbo.Employees WHERE Email = @e2;   -- clean index seek
```

Fix: declare the parameter with the column's exact type (in ADO.NET `SqlDbType.VarChar` with a size; in EF Core configure `IsUnicode(false)`).

**Pitfall 2: strings vs numbers.** INT beats VARCHAR, so the string is converted. If any string is not numeric, the query fails at run time.

```sql
SELECT 1 + '1';            -- 2    ('1' converted to INT)
SELECT '1' + '1';          -- 11   (both strings: concatenation)
SELECT 1 + 'a';            -- ERROR: Conversion failed when converting the varchar value 'a' to data type int

-- A VARCHAR column of codes compared to a number converts the COLUMN for every row
-- WHERE PolicyCode = 1001     -- may scan and may fail on 'POL-1001'
-- WHERE PolicyCode = '1001'   -- correct
```

**Pitfall 3: string concatenation with numbers needs explicit conversion or CONCAT.**

```sql
SELECT 'Salary: ' + Salary FROM dbo.Employees WHERE EmpId = 2;
-- ERROR: Error converting data type varchar to numeric

SELECT 'Salary: ' + CAST(Salary AS VARCHAR(20)) FROM dbo.Employees WHERE EmpId = 2;   -- Salary: 90000.00
SELECT CONCAT('Salary: ', Salary) FROM dbo.Employees WHERE EmpId = 2;                 -- Salary: 90000.00
```

**Pitfall 4: DECIMAL result precision.** Multiplying and dividing large `DECIMAL`s can push precision past 38, and SQL Server then cuts the scale (minimum 6 decimals). Keep precisions realistic instead of declaring everything `DECIMAL(38,10)`.

**Spotting them:** look for `CONVERT_IMPLICIT` in execution plans and the yellow warning triangle on the SELECT operator.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `DECIMAL` = `NUMERIC`; always give precision and scale. `DECIMAL` alone is `DECIMAL(18,0)`.
- `INT / INT` is integer division: `7 / 2 = 3`. Multiply by `1.0` or cast first.
- `FLOAT`/`REAL` are approximate: never for money or equality comparisons.
- `MONEY` has 4 fixed decimals and loses precision in division; prefer `DECIMAL`.
- `CHAR` pads to fixed length; `VARCHAR` stores actual length + 2 bytes. Trailing spaces are ignored in `=` and `LEN`.
- `NVARCHAR` is Unicode (2 bytes per char); use the `N'...'` prefix for Unicode literals.
- `VARCHAR` without length = 1 in declarations, 30 in `CAST`.
- Use `DATE` and `DATETIME2` in new code; `DATETIME` rounds to 3.33 ms and starts in 1753.
- Filter dates with half-open ranges: `>= '2025-01-01' AND < '2026-01-01'`.
- `ROWVERSION`/`TIMESTAMP` is not a date; it is a row version number.
- JSON lives in `NVARCHAR(MAX)` before SQL Server 2025; a native `json` type exists in Azure SQL and 2025.
- Mismatched types cause `CONVERT_IMPLICIT`, which can block index seeks; match parameter types to column types.

**Cheat sheet**

```sql
-- Numbers
TINYINT(1) SMALLINT(2) INT(4) BIGINT(8)
DECIMAL(10,2)            -- exact, 8 digits . 2 digits
FLOAT / REAL             -- approximate
SELECT 7 / 2, 7 / 2.0;   -- 3, 3.500000

-- Strings
CHAR(2) VARCHAR(100) NVARCHAR(100) NVARCHAR(MAX)
N'नमस्ते'                 -- Unicode literal
SELECT LEN('ab  '), DATALENGTH('ab  ');      -- 2, 4
... COLLATE Latin1_General_CS_AS             -- case-sensitive compare

-- Dates
DATE  TIME(0)  DATETIME2(3)  DATETIMEOFFSET(0)
SELECT SYSDATETIME(), SYSUTCDATETIME(), SYSDATETIMEOFFSET();
WHERE d >= '20250101' AND d < '20260101'     -- half-open range

-- Others
BIT  UNIQUEIDENTIFIER (NEWID / NEWSEQUENTIALID)  VARBINARY(MAX)  ROWVERSION
ISJSON(@j)  JSON_VALUE(@j,'$.a')  OPENJSON(@j)  FOR JSON PATH
```

**Checklist**

- [ ] Explain precision and scale and predict what `DECIMAL(5,2)` does with 123.456 and 1234.5
- [ ] Show integer division and two ways to avoid it
- [ ] Demonstrate why `0.1 + 0.2 = 0.3` fails for FLOAT
- [ ] Compare CHAR, VARCHAR and NVARCHAR, including storage and the N prefix
- [ ] Explain DATETIME vs DATETIME2 and write a correct date-range filter
- [ ] Know when to use DATETIMEOFFSET
- [ ] Pick a type for money, phone numbers, flags, timestamps and keys
- [ ] Find a CONVERT_IMPLICIT warning in a plan and fix it by matching parameter types

**Interview questions (short answers)**

1. **DECIMAL vs NUMERIC?** No difference in SQL Server; they are synonyms.
2. **What are precision and scale?** Precision is total digits (max 38), scale is digits after the decimal point.
3. **DECIMAL vs FLOAT?** DECIMAL is exact fixed-point; FLOAT is approximate binary floating-point with a larger range. Use DECIMAL for money.
4. **Why avoid MONEY?** Fixed 4-decimal scale causes rounding errors in division/multiplication, and it is non-standard.
5. **What does `SELECT 5 / 2` return?** 2, because integer divided by integer is integer division.
6. **CHAR vs VARCHAR?** CHAR is fixed length and padded; VARCHAR stores only actual characters plus 2 bytes of length.
7. **VARCHAR vs NVARCHAR?** NVARCHAR stores Unicode (UTF-16, 2 bytes per character) and supports every language; VARCHAR uses a single code page (or UTF-8 with a UTF-8 collation in 2019+).
8. **Why the N prefix?** It makes the literal Unicode; without it, characters outside the code page become `?` before reaching the column.
9. **LEN vs DATALENGTH?** LEN counts characters excluding trailing spaces; DATALENGTH counts bytes including them.
10. **DATETIME vs DATETIME2?** DATETIME2 has a larger range, precision up to 100 ns, optional smaller storage and no odd rounding; DATETIME rounds to .000/.003/.007 seconds.
11. **When use DATETIMEOFFSET?** When you must know the exact instant and the original time zone offset, e.g. events from users in many time zones.
12. **What is ROWVERSION?** An auto-updating 8-byte binary number per row, used for optimistic concurrency; not a date.
13. **NEWID vs NEWSEQUENTIALID?** NEWID is random (fragmenting clustered indexes); NEWSEQUENTIALID generates increasing GUIDs and can only be used as a column DEFAULT.
14. **What is implicit conversion and why care?** Automatic type conversion by precedence; when it converts a column, it can prevent index seeks and slow queries.
15. **How is JSON stored in SQL Server?** In NVARCHAR(MAX) with JSON functions (2016+); a native `json` type exists in Azure SQL and SQL Server 2025.
