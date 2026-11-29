# SQL Hospital Claims Reports

A pure SQL project: build a reporting layer of views and stored procedures on top of the site's `TechNotesDb` sample database, the kind of report pack a health insurer's operations team uses every morning. It is a great beginner project because every report answers a real business question, the data is small enough to check by hand, and it exercises nearly every topic in the SQL Server section.

| | |
| --- | --- |
| **Level** | Beginner |
| **Time** | 1 weekend |
| **Stack** | SQL Server 2022 (Developer, LocalDB or Docker), T-SQL, SSMS or VS Code `mssql`; optional Excel, Power BI or a C# console app |
| **You'll practise** | Joins & anti-joins, GROUP BY & ROLLUP, window functions, views, stored procedures with parameters, indexes, date arithmetic, NULL handling |

## 1. What You'll Build

A schema called `rpt` containing 14 report objects (views and stored procedures) that answer questions such as:

- How many claims are in each status, and how much money is involved?
- Which hospitals have the best settlement ratio?
- What is each patient's largest claim, and how much of their cover have they used?
- How is claim volume trending month by month?
- Which policies expire soon, and which pending claims are getting old?
- Is there any bad data (claims outside the policy period, approved amounts above the claim)?

Plus a set of indexes to support the reports, a parameterised claims search procedure, and a verification script that checks every report against the expected numbers below.

```text
TechNotesDb
├─ dbo   (tables from the Sample Database page: Patients, Policies, Hospitals, Claims, ...)
└─ rpt   (your work: views, procedures)
   ├─ vw_ClaimDetails, vw_ClaimsByStatus, vw_HospitalSettlement, ...
   └─ usp_TopClaimsPerPatient, usp_PoliciesNearExpiry, usp_SearchClaims, ...
```

Keep the scripts in a Git repository as numbered files:

```text
sql-claims-reports/
├─ 00-create-database.sql      (copied from the Sample Database page)
├─ 01-schema.sql               (CREATE SCHEMA rpt)
├─ 02-views.sql
├─ 03-procedures.sql
├─ 04-indexes.sql
├─ 05-verify.sql               (asserts expected results)
├─ samples/                    (exported CSV / Excel / screenshots)
└─ README.md
```

## 2. Features

**Must have**

- A base view joining claims to policies, patients and hospitals, used by most other reports.
- Summary reports: claims by status, by hospital (with settlement ratio), by patient city (with subtotals), and overall averages.
- Window function reports: largest claims per patient, monthly trend with change and running total, cover usage per policy.
- Date-driven procedures with an `@AsOf` parameter: policies near expiry, pending claims ageing.
- Gap reports: patients without claims, hospitals without claims.
- A data quality report that should return zero rows.
- A parameterised, paged claims search procedure with optional filters.
- Supporting indexes, with a note on which report each one serves.
- A verification script proving the reports match the expected output.

**Nice to have**

- Export reports to Excel (SSMS "Save Results As", or Power Query in Excel).
- A one-page Power BI report built on the views.
- A small C# console app that runs the procedures and prints formatted tables.
- A calendar CTE so the monthly trend shows months with zero claims.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| The tables and seed data | Sample Database |
| `INNER`/`LEFT JOIN`, `NOT EXISTS` | Joins; Subqueries & Set Operators |
| `COUNT`, `SUM`, `AVG`, `GROUP BY`, `ROLLUP` | Aggregates, GROUP BY & HAVING |
| `ROW_NUMBER`, `LAG`, running `SUM() OVER` | Window Functions |
| Readable multi-step queries | CTEs & Recursive Queries |
| `CREATE OR ALTER VIEW` | Views |
| Parameters, defaults, validation, `THROW` | Stored Procedures |
| Covering and filtered indexes, execution plans | Indexes; Query Performance & Execution Plans |
| Why the schema looks like it does | Normalization & Database Design |
| Testing changes safely | Transactions & ACID |
| Calling reports from C# (optional) | SQL Server from C# (ADO.NET, Dapper & EF Core) |

## 4. Data Model

You use the existing health-insurance tables exactly as created on the Sample Database page. No new tables are needed.

```mermaid
erDiagram
    Patients ||--o{ Policies : buys
    Policies ||--o{ Claims : raises
    Hospitals ||--o{ Claims : treats
    Patients {
        int PatientId PK
        varchar Name
        char Gender
        date DOB
        varchar City
    }
    Policies {
        int PolicyId PK
        int PatientId FK
        varchar PolicyNo
        decimal SumInsured
        date StartDate
        date EndDate
    }
    Hospitals {
        int HospitalId PK
        varchar Name
        varchar City
    }
    Claims {
        int ClaimId PK
        int PolicyId FK
        int HospitalId FK
        date ClaimDate
        decimal Amount
        decimal ApprovedAmount
        varchar Status
    }
```

Facts about the data that drive the expected results: 5 patients (Imran Khan has no policy), 4 policies, 4 hospitals (Sunrise has no claims), 7 claims totalling 605,000 claimed and 360,000 approved. Pending claims have `ApprovedAmount = NULL`; the rejected claim has `ApprovedAmount = 0`.

If you build the optional C# console report, map report rows to records:

```csharp
namespace ClaimsReports;

public record StatusSummary(string Status, int ClaimCount, decimal TotalClaimed, decimal TotalApproved);
public record HospitalSettlement(string HospitalName, int ClaimCount, decimal TotalClaimed,
                                 int DecidedClaims, decimal? ApprovalRatePct, decimal? SettlementRatioPct);
public record ClaimSearchRow(int ClaimId, DateOnly ClaimDate, string PatientName,
                             string HospitalName, decimal Amount, decimal? ApprovedAmount, string Status);
```

## 5. API Endpoints / Commands / Screens

The "screens" of this project are the reports. Expected results below are for the unmodified seed data; your output must match exactly.

| # | Object | Type | Business question |
| --- | --- | --- | --- |
| 1 | `rpt.vw_ClaimDetails` | View | One row per claim with patient, policy and hospital names (7 rows) |
| 2 | `rpt.vw_ClaimsByStatus` | View | Count and money per status |
| 3 | `rpt.vw_HospitalSettlement` | View | Approval rate and settlement ratio per hospital, including hospitals with no claims |
| 4 | `rpt.vw_ClaimsByPatientCity` | View | Claims per patient city with a grand total (`ROLLUP`) |
| 5 | `rpt.vw_ClaimAverages` | View | Average claim, average approved amount, average payout % |
| 6 | `rpt.usp_TopClaimsPerPatient` | Procedure (`@TopN`) | Each patient's largest claim(s) |
| 7 | `rpt.vw_MonthlyClaimTrend` | View | Claims per month, change from previous month, running total |
| 8 | `rpt.vw_PolicyCoverUsage` | View | Running total of claims per policy and cover remaining |
| 9 | `rpt.usp_PoliciesNearExpiry` | Procedure (`@AsOf`, `@Days`) | Policies ending within N days |
| 10 | `rpt.usp_PendingClaimsAgeing` | Procedure (`@AsOf`) | How long pending claims have waited, bucketed |
| 11 | `rpt.vw_PatientsWithoutClaims` | View | Patients who have never claimed |
| 12 | `rpt.vw_HospitalsWithoutClaims` | View | Network hospitals with no claims |
| 13 | `rpt.vw_ClaimDataQuality` | View | Claims breaking business rules (expect 0 rows) |
| 14 | `rpt.usp_SearchClaims` | Procedure (filters + paging) | Flexible claims search for the operations team |

**Expected output for the seed data**

Report 2, `SELECT * FROM rpt.vw_ClaimsByStatus ORDER BY Status;`

```text
Status    ClaimCount  TotalClaimed  TotalApproved
Approved  1            30000.00      30000.00
Pending   2           135000.00          0.00
Rejected  1            85000.00          0.00
Settled   3           355000.00     330000.00
```

Report 3, `ORDER BY TotalClaimed DESC` (ratios use decided claims only, i.e. not Pending):

```text
HospitalName  ClaimCount  TotalClaimed  DecidedClaims  ApprovalRatePct  SettlementRatioPct
Apollo Plus   2           310000.00     2              100.00           93.55
Lifeline      2           150000.00     1              100.00           100.00
City Care     3           145000.00     2              50.00            30.77
Sunrise       0                0.00     0              NULL             NULL
```

Report 4 (approved amounts ignore NULLs):

```text
PatientCity  ClaimCount  TotalClaimed  TotalApproved
Delhi        2           310000.00     290000.00
Mumbai       2           115000.00      30000.00
Pune         3           180000.00      40000.00
All cities   7           605000.00     360000.00
```

Report 5 (one row):

```text
TotalClaims  AvgClaimAmount  AvgApprovedAmount  AvgPayoutPct  LargestClaim  SmallestClaim
7            86428.57        72000.00           95.22         250000.00     15000.00
```

`AvgApprovedAmount` averages the 5 decided claims (360,000 / 5; the rejected 0 counts, pending NULLs do not). `AvgPayoutPct` averages `ApprovedAmount / Amount` for Approved and Settled claims: (88.89 + 100 + 92 + 100) / 4.

Report 6, `EXEC rpt.usp_TopClaimsPerPatient @TopN = 1;`

```text
PatientName  ClaimId  ClaimDate   Amount     Status    PatientClaims  PatientTotal
Arjun Mehta  1005     2024-03-20  250000.00  Settled   2              310000.00
Kavya Nair   1007     2025-11-05   15000.00  Pending   1               15000.00
Ravi Kumar   1002     2025-09-02  120000.00  Pending   2              165000.00
Sunita Shah  1004     2025-12-01   85000.00  Rejected  2              115000.00
```

Report 7, `ORDER BY ClaimMonth`:

```text
ClaimMonth  ClaimCount  TotalClaimed  ChangeFromPrev  RunningTotal
2024-03     1           250000.00     NULL            250000.00
2024-08     1            60000.00     -190000.00      310000.00
2025-05     1            45000.00     -15000.00       355000.00
2025-07     1            30000.00     -15000.00       385000.00
2025-09     1           120000.00      90000.00       505000.00
2025-11     1            15000.00     -105000.00      520000.00
2025-12     1            85000.00      70000.00       605000.00
```

Report 8, `ORDER BY PolicyNo, ClaimDate`:

```text
PolicyNo  ClaimId  ClaimDate   Amount     SumInsured  RunningClaimed  RemainingCover
POL-1001  1001     2025-05-10   45000.00   500000.00   45000.00       455000.00
POL-1001  1002     2025-09-02  120000.00   500000.00  165000.00       335000.00
POL-1002  1003     2025-07-15   30000.00   300000.00   30000.00       270000.00
POL-1002  1004     2025-12-01   85000.00   300000.00  115000.00       185000.00
POL-1003  1005     2024-03-20  250000.00  1000000.00  250000.00       750000.00
POL-1003  1006     2024-08-11   60000.00  1000000.00  310000.00       690000.00
POL-1004  1007     2025-11-05   15000.00   200000.00   15000.00       185000.00
```

Report 9, `EXEC rpt.usp_PoliciesNearExpiry @AsOf = '2026-01-15', @Days = 90;`

```text
PolicyNo  PatientName  EndDate     DaysLeft  SumInsured  PendingClaims
POL-1001  Ravi Kumar   2026-03-31  75        500000.00   1
```

With `@Days = 180` a second row appears: `POL-1002  Sunita Shah  2026-05-31  136  300000.00  0`. POL-1003 has already expired and POL-1004 ends too late. (Run it with today's date and you get no rows, because every seed policy ends on or before 2026-09-30; that is why `@AsOf` exists.)

Report 10, `EXEC rpt.usp_PendingClaimsAgeing @AsOf = '2026-01-15';`

```text
ClaimId  PatientName  HospitalName  ClaimDate   Amount     DaysPending  AgeBucket
1002     Ravi Kumar   Lifeline      2025-09-02  120000.00  135          90+ days
1007     Kavya Nair   City Care     2025-11-05   15000.00  71           61-90 days
```

Report 11 (Imran Khan has no policy, so no claims; Kavya Nair has claim 1007):

```text
PatientId  Name        City    PolicyCount
105        Imran Khan  Mumbai  0
```

Report 12:

```text
HospitalId  Name     City
4           Sunrise  Pune
```

Report 13: **0 rows.** Every claim falls inside its policy period, no approved amount exceeds the claim, and every status agrees with its `ApprovedAmount`.

Report 14, `rpt.usp_SearchClaims` (sorted newest first):

| Call | Expected ClaimIds |
| --- | --- |
| `@Status = 'Pending'` | 1007, 1002 |
| `@HospitalId = 1, @FromDate = '2025-06-01'` | 1004, 1007 |
| `@PatientName = 'Shah'` | 1004, 1003 |
| `@MinAmount = 100000` | 1002, 1005 |
| no parameters, `@PageSize = 3, @PageNumber = 2` | 1002, 1003, 1001 |

The last row: all 7 claims newest first are 1004, 1007, 1002, 1003, 1001, 1006, 1005, so page 2 of size 3 is 1002, 1003, 1001.

## 6. Step-by-Step Build Plan

### Milestone 1: Database and Schema

Run the create and seed scripts from the Sample Database page, then create a schema for your work so it is clearly separated from the tables.

```sql
USE TechNotesDb;
GO
CREATE SCHEMA rpt AUTHORIZATION dbo;
GO
```

**Done when:** `SELECT COUNT(*) FROM dbo.Claims` returns 7 and the `rpt` schema exists.

### Milestone 2: The Base View and Status Summary

Write the join once; other reports build on it.

```sql
CREATE OR ALTER VIEW rpt.vw_ClaimDetails
AS
SELECT c.ClaimId, c.ClaimDate, c.Status, c.Amount, c.ApprovedAmount,
       p.PolicyId, p.PolicyNo, p.SumInsured,
       pt.PatientId, pt.Name AS PatientName, pt.City AS PatientCity,
       h.HospitalId, h.Name AS HospitalName, h.City AS HospitalCity
FROM dbo.Claims    AS c
JOIN dbo.Policies  AS p  ON p.PolicyId   = c.PolicyId
JOIN dbo.Patients  AS pt ON pt.PatientId = p.PatientId
JOIN dbo.Hospitals AS h  ON h.HospitalId = c.HospitalId;
GO
```

A view cannot contain `ORDER BY` (unless it also uses `TOP`, which is a hack). Sort when you query the view.

For `vw_ClaimsByStatus`, remember that `SUM` over only NULLs returns NULL, so wrap it: `ISNULL(SUM(ApprovedAmount), 0)`.

**Done when:** report 1 returns 7 rows and report 2 matches the expected output.

### Milestone 3: Aggregate Reports

The hospital report needs a `LEFT JOIN` from `Hospitals` so Sunrise appears, and `NULLIF` to avoid dividing by zero.

```sql
CREATE OR ALTER VIEW rpt.vw_HospitalSettlement
AS
SELECT h.HospitalId, h.Name AS HospitalName,
       COUNT(c.ClaimId)                AS ClaimCount,      -- COUNT(column) ignores the NULL row
       ISNULL(SUM(c.Amount), 0)        AS TotalClaimed,
       SUM(CASE WHEN c.Status <> 'Pending' THEN 1 ELSE 0 END) AS DecidedClaims,
       CAST(100.0 * SUM(CASE WHEN c.Status IN ('Approved', 'Settled') THEN 1 ELSE 0 END)
            / NULLIF(SUM(CASE WHEN c.Status <> 'Pending' THEN 1 ELSE 0 END), 0)
            AS DECIMAL(5,2))           AS ApprovalRatePct,
       CAST(100.0 * SUM(c.ApprovedAmount)
            / NULLIF(SUM(CASE WHEN c.Status <> 'Pending' THEN c.Amount END), 0)
            AS DECIMAL(5,2))           AS SettlementRatioPct
FROM dbo.Hospitals AS h
LEFT JOIN dbo.Claims AS c ON c.HospitalId = h.HospitalId
GROUP BY h.HospitalId, h.Name;
GO
```

Write report 4 with `GROUP BY ROLLUP (PatientCity)` and label the total row with `CASE WHEN GROUPING(PatientCity) = 1 THEN 'All cities' ELSE PatientCity END`. Write report 5 yourself; cast averages to `DECIMAL(12,2)` and remember `AVG` skips NULLs.

**Done when:** reports 3, 4 and 5 match exactly, including the NULL ratios for Sunrise.

### Milestone 4: Window Function Reports

Top N per group is the classic `ROW_NUMBER` pattern. Window aggregates add context without collapsing rows.

```sql
CREATE OR ALTER PROCEDURE rpt.usp_TopClaimsPerPatient
    @TopN INT = 1
AS
BEGIN
    SET NOCOUNT ON;
    IF @TopN < 1 THROW 50001, '@TopN must be at least 1.', 1;

    WITH Ranked AS (
        SELECT PatientName, ClaimId, ClaimDate, Amount, Status,
               ROW_NUMBER() OVER (PARTITION BY PatientId ORDER BY Amount DESC, ClaimId) AS RowNo,
               COUNT(*)    OVER (PARTITION BY PatientId) AS PatientClaims,
               SUM(Amount) OVER (PARTITION BY PatientId) AS PatientTotal
        FROM rpt.vw_ClaimDetails
    )
    SELECT PatientName, ClaimId, ClaimDate, Amount, Status, PatientClaims, PatientTotal
    FROM Ranked
    WHERE RowNo <= @TopN
    ORDER BY PatientName, RowNo;
END;
GO
```

The monthly trend nests an aggregate inside a window function, which surprises most people the first time:

```sql
SELECT CONVERT(CHAR(7), ClaimDate, 120) AS ClaimMonth,          -- 'yyyy-MM'
       COUNT(*)    AS ClaimCount,
       SUM(Amount) AS TotalClaimed,
       SUM(Amount) - LAG(SUM(Amount)) OVER (ORDER BY CONVERT(CHAR(7), ClaimDate, 120)) AS ChangeFromPrev,
       SUM(SUM(Amount)) OVER (ORDER BY CONVERT(CHAR(7), ClaimDate, 120)
                              ROWS UNBOUNDED PRECEDING)           AS RunningTotal
FROM dbo.Claims
GROUP BY CONVERT(CHAR(7), ClaimDate, 120);
```

For report 8, use `SUM(Amount) OVER (PARTITION BY PolicyId ORDER BY ClaimDate, ClaimId ROWS UNBOUNDED PRECEDING)`. Always state `ROWS`: the default frame is `RANGE`, which treats rows with equal sort keys as one and is slower.

**Done when:** reports 6, 7 and 8 match, and `@TopN = 2` returns all 7 claims.

### Milestone 5: Date-Driven and Gap Reports

Never hard-code today's date in a report. Accept `@AsOf` with a default, so the report is testable and can be re-run for any day.

```sql
CREATE OR ALTER PROCEDURE rpt.usp_PoliciesNearExpiry
    @AsOf DATE = NULL,
    @Days INT  = 90
AS
BEGIN
    SET NOCOUNT ON;
    SET @AsOf = ISNULL(@AsOf, CAST(GETDATE() AS DATE));

    SELECT p.PolicyNo, pt.Name AS PatientName, p.EndDate,
           DATEDIFF(DAY, @AsOf, p.EndDate) AS DaysLeft, p.SumInsured,
           (SELECT COUNT(*) FROM dbo.Claims AS c
            WHERE c.PolicyId = p.PolicyId AND c.Status = 'Pending') AS PendingClaims
    FROM dbo.Policies AS p
    JOIN dbo.Patients AS pt ON pt.PatientId = p.PatientId
    WHERE p.EndDate >= @AsOf
      AND p.EndDate <= DATEADD(DAY, @Days, @AsOf)
    ORDER BY p.EndDate;
END;
GO
```

Write `usp_PendingClaimsAgeing` the same way, with a `CASE` for buckets (`0-30 days`, `31-60 days`, `61-90 days`, `90+ days`). For reports 11 and 12 use `NOT EXISTS` (anti-join); compare with the `LEFT JOIN ... WHERE x IS NULL` version and check they return the same row. For report 13, combine rule checks with `OR`: claim date outside the policy period, `ApprovedAmount > Amount`, Pending with a non-NULL approved amount, Approved/Settled with a NULL one, Rejected with a non-zero one.

**Done when:** reports 9 to 13 match, and inserting a bad claim inside a transaction makes report 13 show it:

```sql
BEGIN TRAN;
INSERT INTO dbo.Claims VALUES (9999, 3, 1, '2025-06-01', 1000, NULL, 'Pending');  -- POL-1003 expired 2024-12-31
SELECT * FROM rpt.vw_ClaimDataQuality;       -- 1 row: 9999
ROLLBACK;
```

### Milestone 6: The Search Procedure

Optional filters use the `(@p IS NULL OR column = @p)` pattern. `OPTION (RECOMPILE)` gives each call a plan for its actual parameters, which matters for "catch-all" queries. Never build the SQL by concatenating user input.

```sql
CREATE OR ALTER PROCEDURE rpt.usp_SearchClaims
    @Status      VARCHAR(10)   = NULL,
    @HospitalId  INT           = NULL,
    @FromDate    DATE          = NULL,
    @ToDate      DATE          = NULL,
    @MinAmount   DECIMAL(12,2) = NULL,
    @PatientName VARCHAR(50)   = NULL,
    @PageNumber  INT           = 1,
    @PageSize    INT           = 20
AS
BEGIN
    SET NOCOUNT ON;
    IF @FromDate > @ToDate THROW 50002, '@FromDate must be on or before @ToDate.', 1;
    IF @PageSize NOT BETWEEN 1 AND 100 THROW 50003, '@PageSize must be 1-100.', 1;

    SELECT ClaimId, ClaimDate, PatientName, HospitalName, Amount, ApprovedAmount, Status
    FROM rpt.vw_ClaimDetails
    WHERE (@Status      IS NULL OR Status     = @Status)
      AND (@HospitalId  IS NULL OR HospitalId = @HospitalId)
      -- TODO: @FromDate, @ToDate, @MinAmount
      AND (@PatientName IS NULL OR PatientName LIKE '%' + @PatientName + '%')
    ORDER BY ClaimDate DESC, ClaimId
    OFFSET (@PageNumber - 1) * @PageSize ROWS FETCH NEXT @PageSize ROWS ONLY
    OPTION (RECOMPILE);
END;
GO
```

**Done when:** every call in the report 14 table returns the expected ClaimIds, and invalid parameters raise a clear error.

### Milestone 7: Indexes

SQL Server does **not** index foreign keys automatically. Add indexes that match how the reports filter, join and sort:

```sql
CREATE INDEX IX_Claims_PolicyId   ON dbo.Claims (PolicyId)   INCLUDE (ClaimDate, Amount, ApprovedAmount, Status);
CREATE INDEX IX_Claims_HospitalId ON dbo.Claims (HospitalId) INCLUDE (Amount, ApprovedAmount, Status);
CREATE INDEX IX_Claims_ClaimDate  ON dbo.Claims (ClaimDate)  INCLUDE (Amount, Status);
CREATE INDEX IX_Claims_Pending    ON dbo.Claims (ClaimDate)  INCLUDE (PolicyId, HospitalId, Amount)
    WHERE Status = 'Pending';                                -- filtered index for the ageing report
CREATE INDEX IX_Policies_PatientId ON dbo.Policies (PatientId);
CREATE INDEX IX_Policies_EndDate   ON dbo.Policies (EndDate) INCLUDE (PatientId, PolicyNo, SumInsured);
```

With 7 rows the optimizer will often still scan, because a scan of one page is cheapest. To see the indexes used, load more data (generate 100,000 claims with a numbers CTE), then compare execution plans and `SET STATISTICS IO ON` reads before and after.

**Done when:** each index is listed in the README next to the report it serves, and you have a before/after logical-reads comparison on a large data set.

### Milestone 8: Verification and Presentation

Write `05-verify.sql` that fails loudly when a report drifts:

```sql
IF (SELECT TotalApproved FROM rpt.vw_ClaimsByStatus WHERE Status = 'Settled') <> 330000
    THROW 50100, 'vw_ClaimsByStatus: Settled total is wrong.', 1;

IF EXISTS (SELECT 1 FROM rpt.vw_ClaimDataQuality)
    THROW 50101, 'vw_ClaimDataQuality should return no rows.', 1;

PRINT 'All report checks passed.';
```

Then present the results: export to Excel, connect Power BI Desktop to the views, or write a console app with `Microsoft.Data.SqlClient` and Dapper:

```csharp
await using var conn = new SqlConnection(connectionString);
var rows = await conn.QueryAsync<StatusSummary>("SELECT * FROM rpt.vw_ClaimsByStatus ORDER BY Status");
```

**Done when:** the verification script prints "All report checks passed." and you have one exported report or dashboard screenshot.

## 7. Stretch Goals

- Add a `ProcessedDate` column to `Claims` (in a copy of the database) and report true average processing time per hospital and status.
- Generate the missing months in the trend with a calendar CTE (or `GENERATE_SERIES`, SQL Server 2022+) and a `LEFT JOIN`.
- Add `PERCENT_RANK` or `NTILE(4)` to bucket claims into quartiles by amount.
- Create an indexed view for claims by hospital and compare plans.
- Use a SQL Database Project (SDK-style `Microsoft.Build.Sql`) so the schema builds and deploys as a `.dacpac`.
- Unit-test the procedures with tSQLt.
- Add row-level security so a hospital user only sees its own claims.
- Wrap the reports in a minimal API (`GET /reports/claims-by-status`) as a bridge to the Web API projects.

## 8. Testing & Deployment

- **Correctness:** run `05-verify.sql` after every change. Check NULL cases explicitly (Sunrise, Imran Khan, pending claims).
- **Safety:** test procedures with bad parameters (`@TopN = 0`, `@FromDate > @ToDate`, `@PageSize = 1000`).
- **Repeatability:** every script uses `CREATE OR ALTER` (SQL Server 2016 SP1+) or `IF NOT EXISTS`, so you can run the whole set twice without errors.
- **Deployment:** run the numbered scripts in order with `sqlcmd`:

```bash
for f in 01-schema.sql 02-views.sql 03-procedures.sql 04-indexes.sql 05-verify.sql; do
  sqlcmd -S localhost -d TechNotesDb -E -b -i "$f" || exit 1
done
```

`-b` stops on the first error; use `-U`/`-P` instead of `-E` for SQL Server in Docker.

## 9. Show It Off

- In the README, list each report with its business question, the object name and a screenshot or a pasted result.
- Include the before/after index comparison (logical reads) on a large generated data set.
- Add a Power BI or Excel screenshot: a status donut, a settlement-ratio bar chart and a monthly trend line.

**Interview talking points**

1. Why reports go in views and procedures (one tested definition, reusable from Excel, Power BI and C#) instead of ad hoc queries.
2. How you handled NULLs: `COUNT(column)` vs `COUNT(*)`, `SUM` over NULLs, `NULLIF` for division, and the pending vs rejected distinction.
3. `ROW_NUMBER` vs `RANK` for top-N per group, and why you set an explicit `ROWS` frame for running totals.
4. Why the date reports take `@AsOf` instead of calling `GETDATE()` inside the query.
5. Which indexes you added, why foreign keys need them, and what the filtered index buys the ageing report.

## 10. Checklist

- [ ] Create `TechNotesDb` with the sample data and the `rpt` schema
- [ ] Base view `vw_ClaimDetails`
- [ ] Status, hospital, city and averages reports match the expected output
- [ ] Top claims per patient with `ROW_NUMBER` and window aggregates
- [ ] Monthly trend with `LAG` and running total
- [ ] Cover usage per policy with a partitioned running total
- [ ] Near-expiry and pending-ageing procedures with `@AsOf`
- [ ] Patients and hospitals without claims using `NOT EXISTS`
- [ ] Data quality view returns 0 rows (and catches a test row)
- [ ] Parameterised, paged `usp_SearchClaims` with validation
- [ ] Indexes created and justified with execution plans
- [ ] Verification script passes
- [ ] Export or dashboard plus README with results
