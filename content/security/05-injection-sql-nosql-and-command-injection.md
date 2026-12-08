# Injection: SQL, NoSQL & Command Injection

How injection happens when data is treated as code, with vulnerable and fixed Claims API examples for SQL (ADO.NET, Dapper, EF Core, dynamic sorting, stored procedures), NoSQL operator injection, OS command injection, LDAP/XPath, and how to test your own app.

## 1. How Injection Works

Injection happens when an application builds a **command in some language** (SQL, a MongoDB query, a shell command, an LDAP filter) by **mixing code and untrusted data in one string**, and the interpreter cannot tell which part is which.

```text
Developer intends:   SELECT * FROM Claims WHERE Status = '<data>'
User sends:          Pending' OR 1=1 --
Interpreter sees:    SELECT * FROM Claims WHERE Status = 'Pending' OR 1=1 --'
                                                         ^^^^^^^^^^^^^^^^ now code
```

The quote ends the string literal early, `OR 1=1` makes the condition always true, and `--` comments out the rest. Every row is returned.

**The universal fix:** keep code and data in **separate channels**. The query text is fixed; values travel separately as **parameters**, and the database treats them only as values, never as SQL.

| Interpreter | Vulnerable pattern | Safe pattern |
| --- | --- | --- |
| SQL | String concatenation / interpolation into SQL | Parameterised queries, ORM LINQ |
| MongoDB | Passing a parsed JSON object from the request as a filter | Typed filters; coerce values to expected types |
| OS shell | Building a command string for `cmd /c` or `sh -c` | Avoid shelling out; pass an argument list without a shell |
| LDAP / XPath | Concatenating into a filter or path | Library escaping functions, parameterised XPath |

Injection is A03 in the OWASP Top 10 (2021) and remains in the 2025 edition. Its impact can include reading all data (confidentiality), changing data (integrity) and, with powerful database accounts, running OS commands on the database server.

Remember: try payloads only against systems you own or are authorised to test, such as your local Claims API.

## 2. SQL Injection in the Claims API (ADO.NET)

**Vulnerable code**

A search endpoint lets officers filter claims by status and patient name.

```csharp
// VULNERABLE: user input concatenated into SQL
app.MapGet("/api/claims/search", async (string status, string? patient, IConfiguration cfg) =>
{
    var sql = "SELECT c.ClaimId, p.Name, c.Amount, c.Status " +
              "FROM Claims c JOIN Policies po ON po.PolicyId = c.PolicyId " +
              "JOIN Patients p ON p.PatientId = po.PatientId " +
              "WHERE c.Status = '" + status + "'";
    if (!string.IsNullOrEmpty(patient))
        sql += " AND p.Name LIKE '%" + patient + "%'";

    await using var conn = new SqlConnection(cfg.GetConnectionString("Claims"));
    await using var cmd = new SqlCommand(sql, conn);
    await conn.OpenAsync();
    // ... read rows
});
```

A request like `GET /api/claims/search?status=Pending'%20OR%201=1%20--` returns every claim from every hospital. Worse inputs could append other statements or use `UNION SELECT` to read other tables (such as `Employees`), depending on the account's permissions.

String interpolation is exactly as dangerous: `$"... WHERE Status = '{status}'"` produces the same string.

**Fixed code: parameterised `SqlCommand`**

```csharp
app.MapGet("/api/claims/search", async (string status, string? patient,
                                        IConfiguration cfg, CancellationToken ct) =>
{
    const string sql = """
        SELECT c.ClaimId, p.Name, c.Amount, c.Status
        FROM Claims c
        JOIN Policies po ON po.PolicyId = c.PolicyId
        JOIN Patients p  ON p.PatientId = po.PatientId
        WHERE c.Status = @status
          AND (@patient IS NULL OR p.Name LIKE '%' + @patient + '%')
        """;

    await using var conn = new SqlConnection(cfg.GetConnectionString("Claims"));
    await using var cmd = new SqlCommand(sql, conn);
    cmd.Parameters.Add("@status",  SqlDbType.VarChar, 10).Value = status;
    cmd.Parameters.Add("@patient", SqlDbType.VarChar, 50).Value = (object?)patient ?? DBNull.Value;

    await conn.OpenAsync(ct);
    await using var reader = await cmd.ExecuteReaderAsync(ct);
    // ... map rows to ClaimSearchDto
});
```

Notes:

- `Parameters.Add` with an explicit `SqlDbType` and size is preferred over `AddWithValue`, which infers types (e.g. `nvarchar` vs `varchar`) and can hurt index use. Both are safe from injection.
- `LIKE` wildcards in the value (`%`, `_`) are still interpreted by `LIKE` but cannot change the query structure. If you must stop users from using wildcards, escape them in the value.
- The query still needs **authorization**: add `AND c.HospitalId = @hospitalId` from the caller's token (see Broken Access Control & IDOR).

## 3. Dapper

Dapper maps parameters from an anonymous object and sends them as real SQL parameters.

```csharp
// SAFE
var rows = await conn.QueryAsync<ClaimSearchDto>(
    """
    SELECT c.ClaimId, p.Name AS PatientName, c.Amount, c.Status
    FROM Claims c
    JOIN Policies po ON po.PolicyId = c.PolicyId
    JOIN Patients p  ON p.PatientId = po.PatientId
    WHERE c.Status = @Status AND c.HospitalId = @HospitalId
    """,
    new { Status = status, HospitalId = hospitalId });

// SAFE: Dapper expands lists for IN clauses into separate parameters
var claims = await conn.QueryAsync<ClaimDto>(
    "SELECT * FROM Claims WHERE ClaimId IN @Ids", new { Ids = new[] { 1001, 1002 } });

// VULNERABLE: Dapper cannot help if you build the string yourself
var bad = await conn.QueryAsync<ClaimDto>($"SELECT * FROM Claims WHERE Status = '{status}'");
```

## 4. EF Core: LINQ, `FromSql` and `FromSqlRaw`

**LINQ is parameterised automatically.**

```csharp
// SAFE: EF Core sends status and hospitalId as parameters
var claims = await db.Claims
    .Where(c => c.Status == status && c.HospitalId == hospitalId)
    .Select(c => new ClaimDto(c.ClaimId, c.Amount, c.Status))
    .ToListAsync(ct);
```

**Raw SQL APIs: the difference is the parameter type**

```csharp
// SAFE: FromSql takes a FormattableString; {status} becomes a DbParameter (@p0)
var a = await db.Claims
    .FromSql($"SELECT * FROM Claims WHERE Status = {status}")
    .ToListAsync(ct);

// SAFE: FromSqlRaw with placeholders and separate values
var b = await db.Claims
    .FromSqlRaw("SELECT * FROM Claims WHERE Status = {0}", status)
    .ToListAsync(ct);

// SAFE: FromSqlRaw with an explicit SqlParameter
var c = await db.Claims
    .FromSqlRaw("SELECT * FROM Claims WHERE Status = @status", new SqlParameter("@status", status))
    .ToListAsync(ct);

// VULNERABLE: concatenation before EF sees the string
var d = await db.Claims
    .FromSqlRaw("SELECT * FROM Claims WHERE Status = '" + status + "'")
    .ToListAsync(ct);

// VULNERABLE: interpolation into a string variable loses the FormattableString
string sql = $"SELECT * FROM Claims WHERE Status = '{status}'";
var e = await db.Claims.FromSqlRaw(sql).ToListAsync(ct);
```

| API | Parameterised? |
| --- | --- |
| LINQ (`Where`, `Select`, ...) | Always |
| `FromSql($"...{x}")`, `FromSqlInterpolated`, `ExecuteSql($"...")`, `Database.SqlQuery<T>($"...")` | Yes: interpolation holes become parameters |
| `FromSqlRaw("...{0}", x)`, `ExecuteSqlRaw("...@p", param)` | Yes, for the placeholders |
| `FromSqlRaw(anyStringYouBuilt)` | **No**, if the string contains user input |

The analyser warning **EF1002** ("risk of SQL injection") flags interpolated strings passed to raw-SQL methods; do not suppress it without understanding it. The Web API section's "API Security Essentials" page has a short version of this table.

## 5. Dynamic ORDER BY and Identifiers

Parameters can only replace **values**, not identifiers (column names, table names) or keywords (`ASC`/`DESC`). A sortable claims list is a classic place where developers fall back to concatenation.

**Vulnerable**

```csharp
// GET /api/claims?sortBy=Amount&dir=DESC
var sql = $"SELECT * FROM Claims WHERE HospitalId = @h ORDER BY {sortBy} {dir}";
```

`sortBy` could contain anything, including a subquery that leaks data through timing or errors.

**Fixed: map user input through an allow-list**

```csharp
private static readonly Dictionary<string, string> SortColumns = new(StringComparer.OrdinalIgnoreCase)
{
    ["date"]   = "ClaimDate",
    ["amount"] = "Amount",
    ["status"] = "Status",
};

public static string BuildOrderBy(string? sortBy, string? dir)
{
    var column = sortBy is not null && SortColumns.TryGetValue(sortBy, out var c) ? c : "ClaimDate";
    var direction = string.Equals(dir, "asc", StringComparison.OrdinalIgnoreCase) ? "ASC" : "DESC";
    return $"ORDER BY {column} {direction}";   // only values from our own dictionary
}
```

**Better with EF Core: map to expressions, no SQL strings at all**

```csharp
IQueryable<Claim> query = db.Claims.Where(c => c.HospitalId == hospitalId);

query = (sortBy?.ToLowerInvariant(), dir?.ToLowerInvariant()) switch
{
    ("amount", "asc") => query.OrderBy(c => c.Amount),
    ("amount", _)     => query.OrderByDescending(c => c.Amount),
    ("status", "asc") => query.OrderBy(c => c.Status),
    ("status", _)     => query.OrderByDescending(c => c.Status),
    (_, "asc")        => query.OrderBy(c => c.ClaimDate),
    _                 => query.OrderByDescending(c => c.ClaimDate),
};
```

If you truly must use an identifier from input in SQL Server, `QUOTENAME()` quotes it safely, but an allow-list is still the better control.

## 6. Stored Procedures and Dynamic SQL

Stored procedures are **not automatically safe**. They are safe when they use parameters as values; they are injectable when they build dynamic SQL by concatenation and run it with `EXEC`.

**Vulnerable procedure**

```sql
CREATE OR ALTER PROCEDURE dbo.SearchClaims
    @Status VARCHAR(10),
    @SortColumn SYSNAME
AS
BEGIN
    DECLARE @sql NVARCHAR(MAX) =
        N'SELECT ClaimId, Amount, Status FROM dbo.Claims WHERE Status = ''' + @Status +
        N''' ORDER BY ' + @SortColumn;
    EXEC (@sql);               -- @Status and @SortColumn are now code
END
```

**Fixed procedure: `sp_executesql` with parameters, allow-listed identifier**

```sql
CREATE OR ALTER PROCEDURE dbo.SearchClaims
    @Status     VARCHAR(10),
    @HospitalId INT,
    @SortColumn SYSNAME = N'ClaimDate'
AS
BEGIN
    SET NOCOUNT ON;

    IF @SortColumn NOT IN (N'ClaimDate', N'Amount', N'Status')
        SET @SortColumn = N'ClaimDate';                       -- allow-list

    DECLARE @sql NVARCHAR(MAX) =
        N'SELECT ClaimId, Amount, Status
          FROM dbo.Claims
          WHERE Status = @pStatus AND HospitalId = @pHospitalId
          ORDER BY ' + QUOTENAME(@SortColumn) + N' DESC';

    EXEC sys.sp_executesql
        @sql,
        N'@pStatus VARCHAR(10), @pHospitalId INT',
        @pStatus = @Status, @pHospitalId = @HospitalId;      -- values stay parameters
END
```

**Calling it safely from C#**

```csharp
await using var cmd = new SqlCommand("dbo.SearchClaims", conn) { CommandType = CommandType.StoredProcedure };
cmd.Parameters.Add("@Status", SqlDbType.VarChar, 10).Value = status;
cmd.Parameters.Add("@HospitalId", SqlDbType.Int).Value = hospitalId;

// VULNERABLE way to call the same procedure:
// new SqlCommand($"EXEC dbo.SearchClaims '{status}', {hospitalId}", conn);
```

## 7. Least-Privilege Database Login

Parameterisation prevents injection; least privilege **limits the damage** if a bug slips through (defence in depth, see Security Principles).

```sql
-- App login: read + specific writes only
CREATE USER ClaimsApiApp FOR LOGIN ClaimsApiApp;
ALTER ROLE db_datareader ADD MEMBER ClaimsApiApp;
GRANT INSERT, UPDATE ON dbo.Claims TO ClaimsApiApp;
GRANT EXECUTE ON dbo.SearchClaims TO ClaimsApiApp;
DENY SELECT ON dbo.Employees TO ClaimsApiApp;     -- the API never needs HR data
```

- Never connect as `sa` or a `db_owner` user from the application.
- Keep `xp_cmdshell` disabled (it is off by default).
- Run migrations with a separate identity in the pipeline.
- In Azure SQL, prefer a managed identity over a SQL password.

## 8. NoSQL Injection (MongoDB Operator Injection)

NoSQL databases don't parse SQL, but they have their own query languages. In MongoDB, queries are objects, and operators start with `$`. If a Node.js API passes request JSON straight into a filter, the client can send **operators instead of values**.

**Vulnerable (Node.js / Express)**

```js
// POST /api/claims/lookup  body: { "patientName": "Ravi Kumar", "policyNo": "POL-1001" }
app.post('/api/claims/lookup', async (req, res) => {
  const claims = await db.collection('claims').find({
    patientName: req.body.patientName,
    policyNo: req.body.policyNo,
  }).toArray();
  res.json(claims);
});
```

With `express.json()`, a body of `{ "patientName": { "$ne": null }, "policyNo": { "$ne": null } }` becomes a filter meaning "patient name is not null and policy number is not null": every claim. The same pattern on a login query can bypass a password check. Operators like `$where` (server-side JavaScript) and `$regex` add more risk.

**Fixed: validate types, build the filter yourself**

```js
import { z } from 'zod';

const LookupSchema = z.object({
  patientName: z.string().min(1).max(50),
  policyNo: z.string().regex(/^POL-\d{4}$/),
});

app.post('/api/claims/lookup', async (req, res) => {
  const parsed = LookupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });

  const { patientName, policyNo } = parsed.data;          // guaranteed strings
  const claims = await db.collection('claims')
    .find({ patientName: { $eq: patientName }, policyNo: { $eq: policyNo }, hospitalId: req.user.hospitalId })
    .project({ _id: 0, claimId: 1, amount: 1, status: 1 })
    .toArray();
  res.json(claims);
});
```

Other controls:

- Mongoose: `mongoose.set('sanitizeFilter', true)` strips `$`-prefixed keys from filters; `trusted()` marks intentional operators. Check the current Mongoose docs.
- Never pass user input to `$where`, `mapReduce` or `$function`; disable server-side JavaScript if you don't use it.
- In .NET, the MongoDB driver's typed builders keep values as values:

```csharp
var filter = Builders<ClaimDoc>.Filter.Eq(c => c.PolicyNo, policyNo)
           & Builders<ClaimDoc>.Filter.Eq(c => c.HospitalId, hospitalId);
var claims = await collection.Find(filter).ToListAsync(ct);
// Avoid: collection.Find(BsonDocument.Parse(userJson))
```

## 9. OS Command Injection

Command injection happens when user input reaches a **shell**. Shells interpret `&`, `|`, `;`, `$( )`, backticks and more.

**Vulnerable: converting an uploaded document with a command-line tool**

```csharp
// VULNERABLE: fileName comes from the upload request
var psi = new ProcessStartInfo("cmd.exe", $"/c pdftotext \"{fileName}\" out.txt");
Process.Start(psi);

// Same problem on Linux
Process.Start("/bin/sh", $"-c \"pdftotext {fileName} out.txt\"");
```

A file name containing a shell metacharacter (for example `a.pdf & whoami`) runs a second command with the API's privileges. Quoting by hand is fragile.

**Fixed: avoid the shell, pass arguments as a list, use your own file names**

```csharp
// 1. Never use the client's file name on disk; generate one
var safePath = Path.Combine(_uploadRoot, $"{Guid.NewGuid():N}.pdf");
await using (var fs = File.Create(safePath)) await file.CopyToAsync(fs, ct);

// 2. Run the tool directly (no cmd.exe / sh), arguments as a list
var psi = new ProcessStartInfo
{
    FileName = "/usr/bin/pdftotext",          // full path, fixed executable
    UseShellExecute = false,
    RedirectStandardOutput = true,
    RedirectStandardError = true,
};
psi.ArgumentList.Add("-q");
psi.ArgumentList.Add(safePath);               // each argument passed separately
psi.ArgumentList.Add("-");                    // write to stdout

using var proc = Process.Start(psi)!;
var text = await proc.StandardOutput.ReadToEndAsync(ct);
await proc.WaitForExitAsync(ct);
```

**Best: don't shell out at all.** Use a .NET library for PDF text extraction or image processing where one exists. If you must run a tool:

- fixed executable path, `UseShellExecute = false`, `ArgumentList` (not a single `Arguments` string built from input);
- validate or replace inputs (generated file names, allow-listed options);
- watch for **argument injection**: a value starting with `-` can be read as an option; use `--` where the tool supports it;
- run the process with minimal OS permissions and a timeout.

## 10. LDAP and XPath Injection (Briefly)

**LDAP injection:** building directory search filters from input.

```csharp
// VULNERABLE: (&(objectClass=user)(sAMAccountName=<input>))
searcher.Filter = $"(&(objectClass=user)(sAMAccountName={username}))";   // input "*" matches everyone

// FIXED: escape LDAP filter special characters ( * ( ) \ NUL ) per RFC 4515
static string EscapeLdap(string s) => s
    .Replace("\\", "\\5c").Replace("*", "\\2a").Replace("(", "\\28")
    .Replace(")", "\\29").Replace("\0", "\\00");
searcher.Filter = $"(&(objectClass=user)(sAMAccountName={EscapeLdap(username)}))";
```

Prefer a vetted library's escaping function if one is available, and validate usernames against an expected pattern.

**XPath injection:** the same idea in XML queries (`//patient[name='" + name + "']`). Use XPath variables (via `XsltArgumentList`/custom `XsltContext`) or, simpler, LINQ to XML with normal C# comparisons.

## 11. Validation Is a Secondary Defence

Input validation is good: it rejects nonsense early and reduces attack surface. But it is **not** the injection fix.

| Validation | Why it's not enough on its own |
| --- | --- |
| Block-list (`'`, `--`, `;`, `DROP`) | Easy to miss variants and encodings; breaks real names like `O'Brien` |
| Allow-list (e.g. `Status` must be one of four values) | Strong for enums and IDs, but free-text fields (patient names, notes) must accept quotes |
| Client-side validation | Bypassed by calling the API directly |

Use **parameterisation** (or typed filters, or argument lists) as the primary control, and **allow-list validation** where the domain allows it:

```csharp
public record ClaimSearchRequest(
    [property: AllowedValues("Pending", "Approved", "Rejected", "Settled")] string Status,
    [property: StringLength(50)] string? Patient);
```

(`AllowedValuesAttribute` exists in .NET 8+.)

## 12. How to Test Your App

Only test systems you own or are authorised to test.

**Code review: search for risky patterns**

```bash
# C#: raw SQL with concatenation or interpolation, shell use
grep -rnE "FromSqlRaw|ExecuteSqlRaw|new SqlCommand\(|SqlQueryRaw" --include=*.cs src/
grep -rnE '"(SELECT|UPDATE|DELETE|INSERT).*" *\+|\$"(SELECT|UPDATE|DELETE|INSERT)' --include=*.cs src/
grep -rnE "Process\.Start|cmd\.exe|/bin/sh|UseShellExecute *= *true" --include=*.cs src/
# Node: request data straight into Mongo filters
grep -rnE "find(One)?\(\{[^}]*req\.(body|query)" --include=*.js --include=*.ts src/
```

SAST tools (Roslyn analysers such as EF1002 and CA2100 "Review SQL queries for security vulnerabilities", Semgrep, CodeQL) find many of these automatically; see Security Testing: SAST, DAST & Code Review.

**Unit and integration tests**

```csharp
[Theory]
[InlineData("Pending' OR 1=1 --")]
[InlineData("x'; DROP TABLE Claims; --")]
public async Task Search_treats_injection_payload_as_plain_value(string status)
{
    await using var app = new ClaimsApiFactory();           // WebApplicationFactory + test DB
    var client = app.CreateClientFor(role: "ClaimsOfficer", hospitalId: 1);

    var response = await client.GetAsync($"/api/claims/search?status={Uri.EscapeDataString(status)}");

    // Either rejected by validation (400) or treated as a literal value (200 with no rows)
    if (response.StatusCode == HttpStatusCode.OK)
        Assert.Empty(await response.Content.ReadFromJsonAsync<List<ClaimSearchDto>>());
    else
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
}

[Fact]
public void Unknown_sort_column_falls_back_to_default()
    => Assert.Equal("ORDER BY ClaimDate DESC", SortBuilder.BuildOrderBy("Amount; SELECT 1", "desc"));
```

Using a real SQL Server in tests (for example with Testcontainers) catches more than an in-memory provider, which doesn't execute SQL.

**DAST with ZAP against localhost**

1. Run the Claims API locally with a test database and synthetic data.
2. Import the OpenAPI document into ZAP and give it a test token for an officer account.
3. Run an **active scan** against `https://localhost:5001` only. ZAP's SQL injection and command injection rules send payloads and look for errors, timing differences and changed responses.
4. Review alerts, fix, add a regression test.

**Other signals:** database errors appearing in API responses (should never happen; return ProblemDetails), unusual query patterns in SQL Server logs, and WAF alerts in test environments.

## 13. Practice

1. **Spot the vulnerability.**
   ```csharp
   var id = Request.Query["id"];
   var claim = db.Claims.FromSqlRaw($"SELECT * FROM Claims WHERE ClaimId = {id}").Single();
   ```
   *Answer:* `FromSqlRaw` receives a plain string already built by interpolation, so `id` is concatenated. Use `FromSql($"... {id}")`, or better, `db.Claims.SingleAsync(c => c.ClaimId == parsedId)`; also parse `id` as `int`.
2. **Spot the vulnerability.**
   ```csharp
   var sql = "SELECT * FROM Claims ORDER BY " + Request.Query["sort"];
   ```
   *Answer:* Identifier injection; parameters can't fix it. Map `sort` through an allow-list or a LINQ `switch`.
3. **Is this safe?**
   ```js
   const user = await users.findOne({ username: String(req.body.username), passwordHash: hash(req.body.password) });
   ```
   *Answer:* The username is coerced to a string, so `{ "$ne": null }` becomes the literal text `"[object Object]"`; the password is hashed. Reasonably safe against operator injection, though schema validation is cleaner and you should compare hashes with a proper password-verification function (see Password Storage & Hashing).
4. **Spot the vulnerability.**
   ```csharp
   Process.Start("powershell", "-Command Compress-Archive -Path " + folder + " -DestinationPath out.zip");
   ```
   *Answer:* Input reaches a shell (PowerShell). Use `System.IO.Compression.ZipFile.CreateFromDirectory` instead.
5. **Which layer limits damage?** If an injection bug exists in the claims search, what stops the attacker reading `Employees` salaries?
   *Answer:* Least privilege: `DENY SELECT ON dbo.Employees` (or no grant at all) for the API's database login.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Injection = untrusted data interpreted as code because code and data share one string.
- The fix is separating them: parameters, typed filters, argument lists.
- EF Core LINQ and `FromSql($"...")` are parameterised; `FromSqlRaw` with a built string is not.
- Identifiers (sort columns, table names) cannot be parameters: use allow-lists or LINQ.
- Stored procedures are safe only if they don't concatenate dynamic SQL; use `sp_executesql` with parameters and `QUOTENAME` for allow-listed identifiers.
- NoSQL injection: request JSON can carry operators like `$ne`; validate types and build filters yourself.
- Avoid shelling out; if you must, no shell, fixed executable, `ArgumentList`, generated file names.
- Validation is a useful secondary defence, not the primary fix.
- Least-privilege DB logins limit damage.
- Test with security unit/integration tests, SAST and ZAP against your own localhost build.

**Cheat sheet**

```csharp
// ADO.NET
cmd.CommandText = "SELECT * FROM Claims WHERE Status = @s AND HospitalId = @h";
cmd.Parameters.Add("@s", SqlDbType.VarChar, 10).Value = status;
cmd.Parameters.Add("@h", SqlDbType.Int).Value = hospitalId;

// Dapper
conn.QueryAsync<ClaimDto>("... WHERE Status = @Status", new { Status = status });

// EF Core
db.Claims.Where(c => c.Status == status);                       // safe
db.Claims.FromSql($"SELECT * FROM Claims WHERE Status = {status}");   // safe
db.Claims.FromSqlRaw("... WHERE Status = {0}", status);         // safe
// db.Claims.FromSqlRaw("... = '" + status + "'");              // INJECTABLE

// Sorting: allow-list -> column name or LINQ expression, never raw input

// T-SQL dynamic SQL
// EXEC sys.sp_executesql @sql, N'@p INT', @p = @Value;  + QUOTENAME(allowListedColumn)

// Process
var psi = new ProcessStartInfo { FileName = "/usr/bin/tool", UseShellExecute = false };
psi.ArgumentList.Add(generatedPath);

// Mongo (.NET)
Builders<ClaimDoc>.Filter.Eq(c => c.PolicyNo, policyNo);
```

**Checklist**

- [ ] No SQL built by concatenation or interpolation of input anywhere
- [ ] Raw EF Core SQL uses `FromSql`/`SqlQuery` interpolation or `FromSqlRaw` placeholders only
- [ ] Sort columns and other identifiers come from an allow-list
- [ ] Stored procedures with dynamic SQL use `sp_executesql` parameters and `QUOTENAME`
- [ ] API database login is least-privilege (no `db_owner`, no `sa`)
- [ ] Node/Mongo endpoints validate request types and build filters explicitly
- [ ] No `cmd.exe`/`sh -c` with input; `ArgumentList` and generated file names
- [ ] Database errors never reach API responses
- [ ] Injection regression tests and a ZAP scan of the local build run in CI

**Interview questions (short answers)**

1. **What is SQL injection?** Untrusted input changing the structure of a SQL query because it was concatenated into the query text.
2. **What is the primary defence?** Parameterised queries (prepared statements), including ORMs that parameterise for you.
3. **Why does `' OR 1=1 --` work on a vulnerable query?** The quote closes the string literal, `OR 1=1` makes the condition always true, and `--` comments out the rest.
4. **Is EF Core immune to SQL injection?** LINQ is parameterised, but `FromSqlRaw`/`ExecuteSqlRaw` with concatenated strings are vulnerable.
5. **`FromSql` vs `FromSqlRaw`?** `FromSql` takes a `FormattableString` and turns interpolated values into parameters; `FromSqlRaw` takes a plain string and parameterises only explicit placeholders.
6. **How do you safely sort by a user-chosen column?** Map the input through an allow-list to known column names or LINQ expressions.
7. **Are stored procedures safe from injection?** Only if they don't build and `EXEC` dynamic SQL from inputs; use `sp_executesql` with parameters.
8. **What is NoSQL injection in MongoDB?** Passing request JSON into a filter so the client can supply operators like `$ne` or `$where` and change the query's meaning.
9. **How do you prevent command injection?** Avoid calling a shell; use libraries; otherwise run a fixed executable with `UseShellExecute = false` and an argument list, with validated or generated inputs.
10. **Why isn't input validation the main fix?** Free-text fields must accept special characters, block-lists miss variants, and client-side checks can be bypassed.
11. **How does least privilege help?** It limits what an injected query can read or change, e.g. no access to `Employees` or `DROP`.
12. **Does `AddWithValue` cause injection?** No; it's parameterised, but type inference can cause performance issues, so prefer `Add` with an explicit type.
13. **How do you test for SQL injection in your app?** Code review and SAST for raw SQL, integration tests with payloads asserting literal treatment, and a ZAP active scan against your local build.
14. **What is second-order SQL injection?** Input stored safely, then later read and concatenated into another query; the fix is the same: parameterise every query, including those using data from your own database.
