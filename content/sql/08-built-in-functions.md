# Built-in Functions

SQL Server's scalar built-in functions for strings, dates, numbers, type conversion, NULL handling, logical choices and system information, with the gotchas interviewers like to ask about (LEN vs DATALENGTH, ISNULL vs COALESCE, DATEDIFF boundaries, age calculation). Aggregate and window functions have their own pages. Examples use the sample database (see "Sample Database").

## 1. String Functions

### LEN vs DATALENGTH

| Function | Returns | Trailing spaces | Unicode |
| --- | --- | --- | --- |
| `LEN(s)` | Number of **characters** | Ignored | Counts characters |
| `DATALENGTH(s)` | Number of **bytes** | Counted | 2 bytes per character for NVARCHAR |

```sql
SELECT LEN('Rohit  '), DATALENGTH('Rohit  ');     -- 5, 7
SELECT LEN(N'Rohit'),  DATALENGTH(N'Rohit');      -- 5, 10
SELECT LEN(''), LEN(NULL);                        -- 0, NULL
SELECT LEN('  Rohit');                            -- 7 (leading spaces count)

SELECT Name, LEN(Name) AS Chars FROM dbo.Employees WHERE DeptId = 3;
-- Neha   4
-- Pooja  5
```

To count characters including trailing spaces: `DATALENGTH(s)` for VARCHAR, `DATALENGTH(s) / 2` for NVARCHAR, or `LEN(s + 'x') - 1`.

### LEFT, RIGHT, SUBSTRING

String positions in T-SQL are **1-based**.

```sql
SELECT LEFT('POL-1001', 3);             -- POL
SELECT RIGHT('POL-1001', 4);            -- 1001
SELECT SUBSTRING('POL-1001', 5, 4);     -- 1001   (start 5, length 4)
SELECT SUBSTRING('POL-1001', 5, 100);   -- 1001   (length past the end is fine)

SELECT PolicyNo, CAST(RIGHT(PolicyNo, 4) AS INT) AS PolicySeq
FROM dbo.Policies;
-- POL-1001  1001
-- POL-1002  1002
-- POL-1003  1003
-- POL-1004  1004
```

### CHARINDEX and PATINDEX

`CHARINDEX(find, string [, start])` returns the position of a substring, or **0** if not found. `PATINDEX('%pattern%', string)` does the same with LIKE-style wildcards.

```sql
SELECT CHARINDEX('-', 'POL-1001');               -- 4
SELECT CHARINDEX('x', 'POL-1001');               -- 0
SELECT PATINDEX('%[0-9]%', 'POL-1001');          -- 5  (first digit)

-- Split patient names into first and last name
SELECT Name,
       LEFT(Name, CHARINDEX(' ', Name) - 1)              AS FirstName,
       SUBSTRING(Name, CHARINDEX(' ', Name) + 1, 100)    AS LastName
FROM dbo.Patients
WHERE City = 'Pune';
-- Ravi Kumar  Ravi   Kumar
-- Kavya Nair  Kavya  Nair

-- Email user and domain
SELECT Name,
       LEFT(Email, CHARINDEX('@', Email) - 1)             AS UserPart,
       SUBSTRING(Email, CHARINDEX('@', Email) + 1, 100)   AS Domain
FROM dbo.Employees
WHERE EmpId IN (2, 8);
-- Rohit  rohit  example.com
-- Sahil  NULL   NULL          (NULL in, NULL out)
```

**Gotcha:** if the separator is missing, `CHARINDEX` returns 0, and `LEFT(Name, -1)` raises "Invalid length parameter passed to the LEFT or SUBSTRING function". Guard it: `LEFT(Name, NULLIF(CHARINDEX(' ', Name), 0) - 1)` or a CASE.

### REPLACE, TRIM, UPPER, LOWER

```sql
SELECT REPLACE('POL-1001', 'POL-', 'P');          -- P1001
SELECT REPLACE('a  b   c', ' ', '');               -- abc (remove all spaces)

SELECT TRIM('   Pune   ');                         -- 'Pune'   (SQL Server 2017+)
SELECT LTRIM('   Pune   '), RTRIM('   Pune   ');   -- 'Pune   ', '   Pune'
SELECT TRIM('.,' FROM '..Pune,,');                 -- 'Pune'   (2017+: remove given characters)
SELECT LTRIM('000123', '0');                       -- '123'    (2022+: LTRIM/RTRIM with characters)

SELECT UPPER(Name), LOWER(Name) FROM dbo.Departments WHERE DeptId = 3;   -- FINANCE, finance
```

Before 2017, use `LTRIM(RTRIM(x))`. `TRIM` removes spaces only (not tabs or line breaks) unless you list those characters: `TRIM(CHAR(9) + CHAR(10) + CHAR(13) + ' ' FROM x)`.

### CONCAT and CONCAT_WS

```sql
SELECT 'Ravi' + ' ' + NULL;                        -- NULL  (+ with NULL gives NULL)
SELECT CONCAT('Ravi', ' ', NULL, 'Kumar');         -- Ravi Kumar   (NULL treated as '')
SELECT CONCAT('Claim ', 1001, ': ', 45000.00);     -- Claim 1001: 45000.00 (converts numbers)

-- CONCAT_WS (2017+): join with a separator, skipping NULLs
SELECT CONCAT_WS(' | ', Name, Email, DeptId) AS Info
FROM dbo.Employees
WHERE EmpId IN (2, 8);
-- Rohit | rohit@example.com | 1
-- Sahil                          (Email and DeptId are NULL, no stray separators)
```

`'Total: ' + 5` fails (`Conversion failed when converting the varchar value 'Total: ' to data type int`), because INT has higher precedence; `CONCAT` avoids this.

### FORMAT

`FORMAT(value, format [, culture])` uses .NET format strings (SQL Server 2012+). Very flexible, but **slow** (CLR call per row): fine for a few rows, avoid on large result sets. Usually formatting belongs in the application.

```sql
SELECT FORMAT(150000, 'N0');                           -- 150,000
SELECT FORMAT(150000, 'N2', 'en-IN');                  -- 1,50,000.00 (Indian grouping)
SELECT FORMAT(CAST('2025-05-10' AS DATE), 'dd MMM yyyy');   -- 10 May 2025
SELECT FORMAT(CAST('2025-05-10' AS DATE), 'dddd');          -- Saturday
SELECT FORMAT(7, 'D5');                                -- 00007
SELECT FORMAT(0.8889, '0.0%');                         -- 88.9%  (% multiplies by 100)
```

Returns `NVARCHAR`, or NULL for an invalid format.

### STRING_SPLIT and STRING_AGG

```sql
-- STRING_SPLIT (2016+): string -> rows
SELECT value FROM STRING_SPLIT('OPD,Dental,Maternity', ',');
-- OPD
-- Dental
-- Maternity      (order NOT guaranteed)

-- 2022+: ordinal column for guaranteed position
SELECT value, ordinal FROM STRING_SPLIT('OPD,Dental,Maternity', ',', 1);
-- OPD 1, Dental 2, Maternity 3

-- Find employees from a comma-separated parameter
DECLARE @Ids VARCHAR(100) = '2,5,9';
SELECT e.Name
FROM dbo.Employees AS e
JOIN STRING_SPLIT(@Ids, ',') AS s ON e.EmpId = CAST(s.value AS INT);
-- Rohit, Neha, Pooja

-- STRING_AGG (2017+): rows -> string (an aggregate)
SELECT DeptId, STRING_AGG(Name, ', ') WITHIN GROUP (ORDER BY Name) AS Team
FROM dbo.Employees
WHERE DeptId IS NOT NULL
GROUP BY DeptId;
-- 1  Amit, Anita, Rohit
-- 2  Priya
-- 3  Neha, Pooja
-- 4  Kabir, Meera
```

The separator for `STRING_SPLIT` must be a single character. Empty strings between separators come back as rows with `''`.

### REPLICATE, STUFF, REVERSE, and friends

```sql
SELECT REPLICATE('*', 5);                          -- *****
SELECT RIGHT(REPLICATE('0', 6) + '42', 6);         -- 000042 (left-pad)

-- Mask emails: keep 2 characters and the domain
SELECT Email,
       LEFT(Email, 2) + REPLICATE('*', CHARINDEX('@', Email) - 3)
                      + SUBSTRING(Email, CHARINDEX('@', Email), 100) AS Masked
FROM dbo.Employees
WHERE EmpId = 2;
-- rohit@example.com  ro***@example.com

-- STUFF(string, start, lengthToDelete, insertText)
SELECT STUFF('POL-1001', 1, 4, 'POLICY#');         -- POLICY#1001
SELECT STUFF('9876543210', 3, 6, '******');        -- 98******10

SELECT REVERSE('Rohit');                           -- tihoR
-- Last part after the final dot: file extension
SELECT RIGHT('claim.scan.pdf', CHARINDEX('.', REVERSE('claim.scan.pdf')) - 1);   -- pdf
```

Other useful ones: `ASCII('A')` = 65, `CHAR(65)` = 'A', `UNICODE(N'₹')` = 8377, `NCHAR(8377)` = '₹', `SPACE(3)`, `QUOTENAME('My Table')` = `[My Table]` (for safe dynamic SQL), `SOUNDEX`/`DIFFERENCE` for sounds-alike matching, `TRANSLATE('a-b_c', '-_', '  ')` = 'a b c' (2017+).

## 2. Date and Time Functions

### Current date and time

| Function | Type | Notes |
| --- | --- | --- |
| `GETDATE()` / `CURRENT_TIMESTAMP` | DATETIME | Server local time, ~3 ms precision |
| `SYSDATETIME()` | DATETIME2(7) | Server local time, 100 ns |
| `GETUTCDATE()` | DATETIME | UTC |
| `SYSUTCDATETIME()` | DATETIME2(7) | UTC, best for audit columns |
| `SYSDATETIMEOFFSET()` | DATETIMEOFFSET(7) | Local time with offset |

```sql
SELECT CAST(GETDATE() AS DATE);      -- today, no time
SELECT CAST(GETDATE() AS TIME(0));   -- current time of day
```

In Azure SQL Database the server time zone is always UTC, so `GETDATE()` returns UTC there. These functions are evaluated once per query (not per row).

### DATEADD

`DATEADD(part, number, date)` adds (or subtracts, with a negative number).

```sql
SELECT DATEADD(DAY,   30, '2025-05-10');        -- 2025-06-09
SELECT DATEADD(MONTH,  1, '2025-01-31');        -- 2025-02-28 (clamped to month end)
SELECT DATEADD(YEAR,  -1, '2024-02-29');        -- 2023-02-28
SELECT DATEADD(HOUR,   5, '2025-05-10 22:00');  -- 2025-05-11 03:00:00.000

-- A one-year policy ends the day before its anniversary
SELECT PolicyNo, StartDate,
       DATEADD(DAY, -1, DATEADD(YEAR, 1, StartDate)) AS ExpectedEnd, EndDate
FROM dbo.Policies
WHERE PolicyId = 1;
-- POL-1001  2025-04-01  2026-03-31  2026-03-31
```

With a string literal as the date, `DATEADD` returns `DATETIME` (time part omitted in the comments above); with a `DATE` column it returns `DATE`.

Date parts: `YEAR (yy)`, `QUARTER (qq)`, `MONTH (mm)`, `DAYOFYEAR (dy)`, `DAY (dd)`, `WEEK (wk)`, `WEEKDAY (dw)`, `HOUR (hh)`, `MINUTE (mi)`, `SECOND (ss)`, `MILLISECOND (ms)`, `MICROSECOND`, `NANOSECOND`. Write the full names; abbreviations like `m` (month) vs `mi` (minute) cause bugs.

### DATEDIFF

`DATEDIFF(part, start, end)` counts how many **boundaries** of that part are crossed between the dates. It does **not** measure elapsed full units.

```sql
SELECT DATEDIFF(DAY, '2025-04-01', '2026-03-31');     -- 364  (POL-1001 duration)
SELECT DATEDIFF(DAY, '2024-01-01', '2024-12-31');     -- 365  (2024 is a leap year)

SELECT DATEDIFF(YEAR,  '2024-12-31', '2025-01-01');   -- 1  (one day apart!)
SELECT DATEDIFF(MONTH, '2025-01-31', '2025-02-01');   -- 1
SELECT DATEDIFF(DAY,   '2025-05-10 23:59', '2025-05-11 00:01');   -- 1 (two minutes apart)

-- Days from policy start to claim
SELECT c.ClaimId, p.StartDate, c.ClaimDate,
       DATEDIFF(DAY, p.StartDate, c.ClaimDate) AS DaysIntoPolicy
FROM dbo.Claims AS c
JOIN dbo.Policies AS p ON p.PolicyId = c.PolicyId
ORDER BY c.ClaimId;
-- 1001  2025-04-01  2025-05-10   39
-- 1002  2025-04-01  2025-09-02  154
-- 1003  2025-06-01  2025-07-15   44
-- 1004  2025-06-01  2025-12-01  183
-- 1005  2024-01-01  2024-03-20   79
-- 1006  2024-01-01  2024-08-11  223
-- 1007  2025-10-01  2025-11-05   35
```

`DATEDIFF` returns INT; for very large differences in small units (milliseconds over 24 days) it overflows. Use `DATEDIFF_BIG` (2016+).

### DATEPART, DATENAME, YEAR/MONTH/DAY

```sql
SELECT DATEPART(MONTH,   '2025-09-02');   -- 9        (INT)
SELECT DATENAME(MONTH,   '2025-09-02');   -- September (NVARCHAR, language dependent)
SELECT DATENAME(WEEKDAY, '2025-09-02');   -- Tuesday
SELECT DATEPART(QUARTER, '2025-09-02');   -- 3
SELECT YEAR('2025-09-02'), MONTH('2025-09-02'), DAY('2025-09-02');   -- 2025, 9, 2

-- Claims per year
SELECT YEAR(ClaimDate) AS ClaimYear, COUNT(*) AS Claims, SUM(Amount) AS Total
FROM dbo.Claims
GROUP BY YEAR(ClaimDate)
ORDER BY ClaimYear;
-- 2024  2  310000.00
-- 2025  5  295000.00
```

`DATEPART(WEEKDAY, ...)` depends on `SET DATEFIRST` (default 7 = Sunday is day 1 for us_english). Prefer `DATENAME(WEEKDAY, ...)` or adjust with `@@DATEFIRST`.

### EOMONTH, DATEFROMPARTS, DATETRUNC

```sql
SELECT EOMONTH('2025-02-10');           -- 2025-02-28
SELECT EOMONTH('2024-02-10');           -- 2024-02-29 (leap year)
SELECT EOMONTH('2025-02-10', 1);        -- 2025-03-31 (offset months)
SELECT DATEADD(DAY, 1, EOMONTH('2025-09-02', -1));   -- 2025-09-01 (first day of month)

SELECT DATEFROMPARTS(2025, 4, 1);                      -- 2025-04-01
SELECT DATETIME2FROMPARTS(2025, 4, 1, 9, 30, 0, 0, 0); -- 2025-04-01 09:30:00
SELECT DATEFROMPARTS(2025, 2, 30);                     -- ERROR: Cannot construct data type date

SELECT DATETRUNC(MONTH, '2025-09-02');  -- 2025-09-01 (SQL Server 2022+)
SELECT DATE_BUCKET(WEEK, 1, CAST('2025-09-02' AS DATE));   -- start of its week bucket (2022+)
```

Other: `ISDATE('2025-02-30')` = 0 (prefer `TRY_CONVERT`), `SWITCHOFFSET`, `TODATETIMEOFFSET`, `AT TIME ZONE` for time zones.

### Age calculation pitfalls

`DATEDIFF(YEAR, DOB, today)` counts year boundaries, so it **overstates the age by one** for anyone whose birthday has not yet come this year.

```sql
DECLARE @AsOf DATE = '2026-03-01';

SELECT Name, DOB,
       DATEDIFF(YEAR, DOB, @AsOf) AS NaiveAge,
       DATEDIFF(YEAR, DOB, @AsOf)
         - CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, DOB, @AsOf), DOB) > @AsOf THEN 1 ELSE 0 END AS Age
FROM dbo.Patients
ORDER BY PatientId;
-- Name         DOB         NaiveAge  Age
-- Ravi Kumar   1985-03-12  41        40   (birthday on 12 March not reached yet)
-- Sunita Shah  1990-07-25  36        35
-- Arjun Mehta  1978-11-02  48        47
-- Kavya Nair   2001-01-18  25        25   (birthday already passed)
-- Imran Khan   1995-05-30  31        30
```

An equivalent integer trick: `(CAST(CONVERT(CHAR(8), @AsOf, 112) AS INT) - CAST(CONVERT(CHAR(8), DOB, 112) AS INT)) / 10000` (for Ravi: (20260301 - 19850312) / 10000 = 40).

Also: dividing `DATEDIFF(DAY, ...)` by 365 or 365.25 gives wrong answers around birthdays and leap years, and people born on 29 February need a business rule (28 Feb or 1 Mar in non-leap years).

## 3. Mathematical Functions

```sql
SELECT ROUND(123.456, 2);      -- 123.460
SELECT ROUND(123.456, 0);      -- 123.000
SELECT ROUND(123.456, -1);     -- 120.000   (negative length rounds left of the point)
SELECT ROUND(2.5, 0);          -- 3.0       (half away from zero for DECIMAL)
SELECT ROUND(-2.5, 0);         -- -3.0
SELECT ROUND(123.456, 2, 1);   -- 123.450   (third argument non-zero = truncate)

SELECT CEILING(75777.78);      -- 75778     (smallest integer >= value)
SELECT FLOOR(75777.78);        -- 75777     (largest integer <= value)
SELECT CEILING(-2.5), FLOOR(-2.5);   -- -2, -3

SELECT ABS(-500);              -- 500
SELECT POWER(2, 10);           -- 1024
SELECT POWER(2, 0.5);          -- 1    (result takes the type of the FIRST argument: INT!)
SELECT POWER(2.0, 0.5);        -- 1.4
SELECT SQRT(16);               -- 4    (FLOAT)
SELECT SQUARE(5);              -- 25   (FLOAT)
SELECT 17 % 5;                 -- 2    (modulo)
SELECT SIGN(-12), PI();        -- -1, 3.14159265358979

-- Average salary rounded
SELECT AVG(Salary) AS AvgRaw, ROUND(AVG(Salary), 2) AS AvgRounded
FROM dbo.Employees;
-- 75777.777777  75777.780000
```

`ROUND` keeps the data type and scale (so trailing zeros remain); cast to change the display: `CAST(AVG(Salary) AS DECIMAL(10,2))` gives 75777.78 (CAST also rounds). Also `EXP`, `LOG`, `LOG10`, trig functions.

### RAND

`RAND()` returns a FLOAT from 0 to 1, but is evaluated **once per query**, so every row gets the same value.

```sql
SELECT Name, RAND() AS R FROM dbo.Employees;                     -- same R on all 9 rows
SELECT Name, RAND(CHECKSUM(NEWID())) AS R FROM dbo.Employees;    -- different per row
SELECT ABS(CHECKSUM(NEWID())) % 100 + 1 AS RandomBetween1And100;
SELECT TOP (3) Name FROM dbo.Employees ORDER BY NEWID();         -- random 3 employees
SELECT RAND(42);                                                 -- seeded: repeatable
```

## 4. Conversion Functions

### CAST and CONVERT

`CAST(expr AS type)` is ANSI. `CONVERT(type, expr [, style])` is T-SQL and adds **style** codes for dates and money.

```sql
SELECT CAST('123' AS INT) + 1;              -- 124
SELECT CAST(82000.75 AS INT);               -- 82000  (decimal to int truncates)
SELECT CAST(82000.75 AS DECIMAL(10,0));     -- 82001  (decimal to decimal rounds)
SELECT CAST(Salary AS VARCHAR(20)) FROM dbo.Employees WHERE EmpId = 1;   -- 150000.00
SELECT CAST('2025-05-10' AS DATE);          -- 2025-05-10
SELECT CAST(1 AS BIT), CAST('true' AS BIT); -- 1, 1
```

**CONVERT date styles** (add 100 for a 4-digit year: 3 = dd/mm/yy, 103 = dd/mm/yyyy)

| Style | Format | `CONVERT(VARCHAR(30), d, style)` for 2025-05-10 14:30 |
| --- | --- | --- |
| 101 | mm/dd/yyyy (US) | 05/10/2025 |
| 103 | dd/mm/yyyy (UK/India) | 10/05/2025 |
| 104 | dd.mm.yyyy | 10.05.2025 |
| 105 | dd-mm-yyyy | 10-05-2025 |
| 106 | dd mon yyyy | 10 May 2025 |
| 23 | yyyy-mm-dd | 2025-05-10 |
| 112 | yyyymmdd (ISO basic) | 20250510 |
| 120 | yyyy-mm-dd hh:mi:ss | 2025-05-10 14:30:00 |
| 126 | ISO 8601 | 2025-05-10T14:30:00 |

```sql
DECLARE @d DATETIME = '2025-05-10T14:30:00';
SELECT CONVERT(VARCHAR(10), @d, 103);    -- 10/05/2025
SELECT CONVERT(VARCHAR(8),  @d, 112);    -- 20250510

-- Style also works when parsing strings
SELECT CONVERT(DATE, '10/05/2025', 103); -- 2025-05-10 (read as dd/mm/yyyy)
SELECT CONVERT(DATE, '10/05/2025', 101); -- 2025-10-05 (read as mm/dd/yyyy)

-- Money style 1: thousands separators
SELECT CONVERT(VARCHAR(20), CAST(150000 AS MONEY), 1);   -- 150,000.00
```

### TRY_CAST, TRY_CONVERT, PARSE, TRY_PARSE

`CAST`/`CONVERT` raise an error on bad data and stop the whole query. The `TRY_` versions (2012+) return **NULL** instead.

```sql
SELECT CAST('abc' AS INT);                        -- ERROR: Conversion failed when converting the varchar value 'abc' to data type int.
SELECT TRY_CAST('abc' AS INT);                    -- NULL
SELECT TRY_CONVERT(DATE, '31/02/2025', 103);      -- NULL (no 31 February)
SELECT TRY_CONVERT(DATE, '28/02/2025', 103);      -- 2025-02-28

-- Find bad rows in a staging table
DECLARE @Staging TABLE (RawAmount VARCHAR(20));
INSERT INTO @Staging VALUES ('45000'), ('12,000'), ('abc'), ('85000.50');
SELECT RawAmount FROM @Staging WHERE TRY_CAST(RawAmount AS DECIMAL(12,2)) IS NULL;
-- 12,000
-- abc

SELECT TRY_CAST(4 AS XML);
-- ERROR: Explicit conversion from data type int to xml is not allowed.
-- (TRY_ only returns NULL for value failures, not for conversions that are never allowed)
```

`PARSE` / `TRY_PARSE` (2012+) convert **strings** to date/number types using .NET culture rules. Flexible but slow (CLR); use them only when culture-aware parsing is needed.

```sql
SELECT PARSE('10/05/2025' AS DATE USING 'en-GB');          -- 2025-05-10
SELECT PARSE('May 10, 2025' AS DATE USING 'en-US');      -- 2025-05-10
SELECT TRY_PARSE('1,50,000.00' AS DECIMAL(12,2) USING 'en-IN');   -- 150000.00
SELECT TRY_PARSE('hello' AS INT);                          -- NULL
```

| Function | Bad value | Style / culture | Speed |
| --- | --- | --- | --- |
| `CAST` | Error | None | Fast |
| `CONVERT` | Error | Style codes | Fast |
| `TRY_CAST` / `TRY_CONVERT` | NULL | None / style codes | Fast |
| `PARSE` / `TRY_PARSE` | Error / NULL | .NET culture | Slow |

## 5. NULL Functions

### ISNULL and COALESCE

Both replace NULL with a fallback.

```sql
SELECT Name, ISNULL(Email, 'no email') AS Email
FROM dbo.Employees WHERE EmpId IN (7, 8);
-- Meera  meera@example.com
-- Sahil  no email

SELECT ClaimId, COALESCE(ApprovedAmount, 0) AS Approved
FROM dbo.Claims WHERE Status = 'Pending';
-- 1002  0.00
-- 1007  0.00

-- COALESCE takes any number of arguments and returns the first non-NULL
SELECT Name, COALESCE(Email, CAST(DeptId AS VARCHAR(10)), 'unknown') AS Contact
FROM dbo.Employees WHERE EmpId = 8;
-- Sahil  unknown
```

**ISNULL vs COALESCE**

| | ISNULL | COALESCE |
| --- | --- | --- |
| Standard | T-SQL only | ANSI |
| Arguments | Exactly 2 | 2 or more |
| Result type | Type of the **first** argument | Highest-precedence type of all arguments |
| Result nullability | NOT NULL if 2nd arg is non-null (matters for `SELECT INTO`, computed columns, indexed views) | Nullable |
| Evaluation | Arguments evaluated once | Rewritten as `CASE`; a subquery argument can be evaluated twice |
| `(NULL, NULL)` | Returns NULL (INT) | Error: at least one argument must not be the NULL constant |

```sql
DECLARE @code VARCHAR(3) = NULL;
SELECT ISNULL(@code, 'UNKNOWN');      -- UNK      (truncated to VARCHAR(3)!)
SELECT COALESCE(@code, 'UNKNOWN');    -- UNKNOWN

SELECT ISNULL('abc', 1);              -- abc
SELECT COALESCE('abc', 1);            -- ERROR: Conversion failed when converting 'abc' to int (INT wins)
```

**Pitfall:** `ISNULL`/`COALESCE` on a column in `WHERE` (`WHERE ISNULL(DeptId, 0) = 1`) blocks index seeks. Write `WHERE DeptId = 1` or `WHERE (DeptId = @d OR (DeptId IS NULL AND @d IS NULL))`.

### NULLIF

`NULLIF(a, b)` returns NULL if `a = b`, otherwise `a`. Main use: avoiding divide-by-zero.

```sql
SELECT 100 / 0;                       -- ERROR: Divide by zero error encountered.
SELECT 100 / NULLIF(0, 0);            -- NULL

-- What share of each claim was approved? (rejected claim has ApprovedAmount = 0)
SELECT ClaimId, Amount, ApprovedAmount,
       CAST(Amount / NULLIF(ApprovedAmount, 0) AS DECIMAL(6,2)) AS ClaimedPerApproved
FROM dbo.Claims
WHERE ClaimId IN (1001, 1002, 1004);
-- 1001   45000.00  40000.00  1.13
-- 1002  120000.00  NULL      NULL
-- 1004   85000.00  0.00      NULL     (no divide-by-zero error)

SELECT NULLIF(TRIM(Email), '') FROM dbo.Employees;   -- turn empty strings into NULL
```

## 6. Logical Functions: IIF, CHOOSE, GREATEST, LEAST

```sql
-- IIF(condition, true_value, false_value)  (2012+, shorthand for CASE)
SELECT Name, IIF(Salary >= 80000, 'Senior', 'Junior') AS Grade
FROM dbo.Employees WHERE DeptId = 1;
-- Anita  Senior
-- Rohit  Senior
-- Amit   Junior

SELECT IIF(NULL = NULL, 'yes', 'no');   -- no  (UNKNOWN goes to the false branch)

-- CHOOSE(index, v1, v2, ...)  1-based; out of range returns NULL
SELECT ClaimId, ClaimDate,
       CHOOSE(DATEPART(QUARTER, ClaimDate), 'Q1', 'Q2', 'Q3', 'Q4') AS Qtr
FROM dbo.Claims
ORDER BY ClaimId;
-- 1001  2025-05-10  Q2
-- 1002  2025-09-02  Q3
-- 1003  2025-07-15  Q3
-- 1004  2025-12-01  Q4
-- 1005  2024-03-20  Q1
-- 1006  2024-08-11  Q3
-- 1007  2025-11-05  Q4
SELECT CHOOSE(5, 'a', 'b');             -- NULL
```

**GREATEST and LEAST** (SQL Server 2022+, Azure SQL) return the largest/smallest of a list of values **across columns** (MAX/MIN work down rows). They **ignore NULLs** and return NULL only if all are NULL.

```sql
SELECT GREATEST(10, 30, 20), LEAST(10, 30, 20);   -- 30, 10
SELECT GREATEST(1, NULL, 3);                      -- 3
SELECT LEAST('Pune', 'Delhi', 'Mumbai');          -- Delhi

-- Payable = the smaller of claimed amount and sum insured
SELECT c.ClaimId, c.Amount, p.SumInsured, LEAST(c.Amount, p.SumInsured) AS MaxPayable
FROM dbo.Claims AS c
JOIN dbo.Policies AS p ON p.PolicyId = c.PolicyId
WHERE c.ClaimId IN (1002, 1005);
-- 1002  120000.00   500000.00  120000.00
-- 1005  250000.00  1000000.00  250000.00

-- Before 2022
SELECT IIF(Amount < 500000, Amount, 500000);
SELECT (SELECT MAX(v) FROM (VALUES (10), (30), (20)) AS t(v));   -- 30
```

## 7. System Functions

```sql
SELECT NEWID();                    -- random UNIQUEIDENTIFIER
SELECT DB_NAME();                  -- TechNotesDb  (current database)
SELECT DB_ID('TechNotesDb');       -- its database_id
SELECT @@SERVERNAME, @@VERSION, @@SPID;   -- server name, version string, session id
SELECT SUSER_SNAME(), USER_NAME(); -- login name, database user name
SELECT HOST_NAME(), APP_NAME();    -- client machine and application
SELECT OBJECT_ID('dbo.Claims');    -- object id, NULL if missing
SELECT OBJECT_NAME(OBJECT_ID('dbo.Claims'));   -- Claims
SELECT COL_LENGTH('dbo.Employees', 'Email');   -- 100 (bytes)
SELECT @@TRANCOUNT;                -- open transactions in this session

UPDATE dbo.Employees SET Salary = Salary WHERE DeptId = 4;
SELECT @@ROWCOUNT;                 -- 2  (rows affected by the previous statement)
```

| Function | Returns |
| --- | --- |
| `@@ROWCOUNT` / `ROWCOUNT_BIG()` | Rows affected by the last statement (reset by the next one) |
| `@@ERROR` | Error number of the last statement (0 = success); prefer TRY...CATCH |
| `ERROR_MESSAGE()`, `ERROR_NUMBER()`, `ERROR_LINE()` | Error details inside a CATCH block |
| `SCOPE_IDENTITY()` | Last identity value in this scope |
| `@@IDENTITY` | Last identity value in the session (any scope) |
| `@@TRANCOUNT` | Nesting level of open transactions |
| `NEWID()` / `NEWSEQUENTIALID()` | Random GUID / sequential GUID (DEFAULT only) |
| `CHECKSUM()`, `HASHBYTES()` | Hash values (HASHBYTES for SHA2_256 etc.) |
| `ISNUMERIC()` | 1 if convertible to *some* numeric type; unreliable (`'$'`, `'1e5'`, `','` return 1), prefer `TRY_CAST` |

**Deterministic vs nondeterministic:** a deterministic function always returns the same result for the same input (`LEN`, `DATEADD`, `ABS`). Nondeterministic ones (`GETDATE`, `NEWID`, `RAND`) cannot be used in indexed computed columns or indexed views.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `LEN` counts characters and ignores trailing spaces; `DATALENGTH` counts bytes (2 per char for NVARCHAR).
- String positions are 1-based; `CHARINDEX` returns 0 when not found, which breaks `LEFT(x, pos - 1)`.
- `+` with NULL returns NULL; `CONCAT` treats NULL as empty; `CONCAT_WS` also skips separators for NULLs.
- `FORMAT` and `PARSE` are CLR-based and slow; avoid on large result sets.
- `STRING_SPLIT` order is not guaranteed unless you use the 2022+ `ordinal` argument.
- `DATEDIFF` counts boundaries crossed, so `DATEDIFF(YEAR, '2024-12-31', '2025-01-01') = 1` and naive ages are off by one.
- `EOMONTH` gives month end; `DATEFROMPARTS` builds dates; `DATETRUNC` (2022+) truncates.
- `POWER` returns the type of its first argument; `ROUND` keeps the scale; `RAND()` is once per query.
- `CAST` decimal to int truncates; `TRY_CAST`/`TRY_CONVERT` return NULL on bad values.
- `ISNULL` uses the first argument's type (can truncate) and takes 2 args; `COALESCE` is ANSI, takes many and uses the highest-precedence type.
- `NULLIF(x, 0)` prevents divide-by-zero.
- `GREATEST`/`LEAST` (2022+) compare across columns and ignore NULLs.
- Wrapping a filtered column in a function (`YEAR(col)`, `ISNULL(col, 0)`) usually prevents index seeks.

**Cheat sheet**

```sql
-- Strings
LEN(s)  DATALENGTH(s)  LEFT(s,n)  RIGHT(s,n)  SUBSTRING(s,start,len)
CHARINDEX('x', s)  PATINDEX('%[0-9]%', s)  REPLACE(s,'a','b')  STUFF(s,start,len,'new')
TRIM(s)  LTRIM(s)  RTRIM(s)  UPPER(s)  LOWER(s)  REVERSE(s)  REPLICATE('0', n)
CONCAT(a, b, c)  CONCAT_WS(', ', a, b)  FORMAT(n, 'N2', 'en-IN')
SELECT value FROM STRING_SPLIT('a,b', ',');   STRING_AGG(Name, ', ') WITHIN GROUP (ORDER BY Name)

-- Dates
SYSDATETIME()  SYSUTCDATETIME()  CAST(GETDATE() AS DATE)
DATEADD(DAY, 30, d)  DATEDIFF(DAY, d1, d2)  DATEPART(MONTH, d)  DATENAME(WEEKDAY, d)
EOMONTH(d)  DATEFROMPARTS(2025, 4, 1)  DATETRUNC(MONTH, d)
-- Age: DATEDIFF(YEAR, DOB, @d) - CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, DOB, @d), DOB) > @d THEN 1 ELSE 0 END

-- Math
ROUND(x, 2)  ROUND(x, 2, 1)  CEILING(x)  FLOOR(x)  ABS(x)  POWER(2.0, 0.5)  SQRT(x)  x % y
RAND(CHECKSUM(NEWID()))

-- Conversion
CAST(x AS INT)  CONVERT(VARCHAR(10), d, 103)  TRY_CAST(x AS INT)  TRY_CONVERT(DATE, s, 103)
PARSE(s AS DATE USING 'en-GB')  TRY_PARSE(s AS INT)

-- NULLs and logic
ISNULL(x, 0)  COALESCE(a, b, c)  NULLIF(x, 0)
IIF(cond, a, b)  CHOOSE(i, 'a', 'b')  GREATEST(a, b)  LEAST(a, b)

-- System
NEWID()  DB_NAME()  @@ROWCOUNT  SCOPE_IDENTITY()  @@TRANCOUNT  OBJECT_ID('dbo.T')
```

**Checklist**

- [ ] Explain LEN vs DATALENGTH with trailing spaces and NVARCHAR
- [ ] Split "First Last" and email "user@domain" with CHARINDEX, LEFT and SUBSTRING
- [ ] Mask a value with STUFF or REPLICATE
- [ ] Use DATEADD, DATEDIFF, EOMONTH and DATEFROMPARTS
- [ ] Calculate age correctly and explain why `DATEDIFF(YEAR, ...)` is wrong
- [ ] Convert dates with CONVERT styles 103, 112 and 120
- [ ] Find bad data with TRY_CAST / TRY_CONVERT
- [ ] List four differences between ISNULL and COALESCE
- [ ] Prevent divide-by-zero with NULLIF
- [ ] Use IIF, CHOOSE, GREATEST and LEAST

**Interview questions (short answers)**

1. **LEN vs DATALENGTH?** LEN returns characters excluding trailing spaces; DATALENGTH returns bytes including them (2 per character for NVARCHAR).
2. **What does CHARINDEX return when the substring is not found?** 0 (and NULL if either input is NULL).
3. **CONCAT vs the + operator?** `+` returns NULL if any operand is NULL and needs explicit conversion of numbers; CONCAT treats NULL as empty and converts automatically.
4. **What is CONCAT_WS?** Concatenate with a separator (2017+), skipping NULL values.
5. **Why avoid FORMAT on large queries?** It calls the .NET CLR for each row and is much slower than CONVERT.
6. **What does `DATEDIFF(YEAR, '2024-12-31', '2025-01-01')` return?** 1, because DATEDIFF counts boundaries crossed, not full periods.
7. **How do you calculate age correctly?** Year difference minus 1 if the birthday has not yet occurred in the target year.
8. **How do you get the last day of a month?** `EOMONTH(date)` (2012+).
9. **CAST vs CONVERT?** CAST is ANSI; CONVERT is T-SQL and supports style codes for date and money formatting.
10. **What does TRY_CAST return for invalid data?** NULL, instead of raising an error (but it still errors for conversions that are never allowed).
11. **ISNULL vs COALESCE?** ISNULL: 2 args, T-SQL, returns first argument's type. COALESCE: many args, ANSI, highest-precedence type, implemented as CASE.
12. **How do you avoid divide-by-zero errors?** Divide by `NULLIF(divisor, 0)` so the result becomes NULL.
13. **Why does RAND() return the same value on every row?** It is evaluated once per query; use `RAND(CHECKSUM(NEWID()))` for per-row values.
14. **What are GREATEST and LEAST?** SQL Server 2022+ functions returning the max/min across a list of values in one row, ignoring NULLs.
15. **Why is `WHERE YEAR(HireDate) = 2021` slow on big tables?** Wrapping the column in a function makes it non-sargable; use a date range instead.
