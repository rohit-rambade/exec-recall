# Builder

A creational pattern for constructing a complex object step by step, separating *how* it is assembled from its final representation. This page covers the telescoping-constructor problem, the classic GoF builder with a director, fluent builders, step builders that enforce order, test data builders, lightweight modern alternatives (records with `with`, object initializers with `required`) and the many builders in .NET.

## 1. Intent

**Separate the construction of a complex object from its representation, so the same construction process can create different representations.** In everyday C#, a builder collects optional settings through readable method calls, validates them, and produces a finished (often immutable) object in a final `Build()` call.

**Analogy:** ordering a custom sandwich. You go step by step: bread, filling, cheese, sauces, toasted or not. The counter staff (builder) assembles it as you speak and hands over the finished sandwich only at the end. A "director" is the menu item "Veg Club": a fixed recipe that tells the builder which steps to run.

## 2. The Problem

A claim report has a few required values and many optional ones.

```csharp
public class ClaimReport
{
    public ClaimReport(string title) : this(title, null) { }
    public ClaimReport(string title, string? hospital) : this(title, hospital, null, null) { }
    public ClaimReport(string title, string? hospital, DateOnly? from, DateOnly? to)
        : this(title, hospital, from, to, null, false) { }
    public ClaimReport(string title, string? hospital, DateOnly? from, DateOnly? to,
                       ClaimStatus? status, bool includeRejected)
        : this(title, hospital, from, to, status, includeRejected, "pdf", true, null) { }
    public ClaimReport(string title, string? hospital, DateOnly? from, DateOnly? to,
                       ClaimStatus? status, bool includeRejected, string format,
                       bool includeTotals, string? watermark)
    { /* assign 9 fields, validate */ }
}

var report = new ClaimReport("Nov settlements", "City Care",
    new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 30), ClaimStatus.Approved,
    false, "xlsx", true, null);
// What is 'false'? What is 'true'? Did I swap from and to? Nobody can tell at the call site.
```

**Pain (the telescoping constructor anti-pattern):**

- Long parameter lists with several `bool` and `null` arguments are unreadable and easy to swap.
- Every new option means another overload.
- Validation that spans parameters (`from <= to`) is buried in a constructor.
- Making the object mutable with setters "to fix it" loses immutability and allows half-configured objects.

## 3. Structure

```mermaid
classDiagram
    class Director {
        +BuildMonthlySettlement(builder, hospital, month)
    }
    class IClaimReportBuilder {
        <<interface>>
        +SetTitle(title)
        +AddHeader(hospital)
        +AddClaims(rows)
        +AddTotals()
        +AddFooter(note)
    }
    class PdfClaimReportBuilder {
        +GetResult() PdfDocument
    }
    class ExcelClaimReportBuilder {
        +GetResult() ExcelWorkbook
    }
    Director --> IClaimReportBuilder : directs
    IClaimReportBuilder <|.. PdfClaimReportBuilder
    IClaimReportBuilder <|.. ExcelClaimReportBuilder
    PdfClaimReportBuilder ..> PdfDocument : builds
    ExcelClaimReportBuilder ..> ExcelWorkbook : builds
```

| Participant | Role | In our example |
| --- | --- | --- |
| Builder | Interface declaring construction steps | `IClaimReportBuilder` |
| Concrete Builder | Implements steps, keeps the product being built, returns it | `PdfClaimReportBuilder`, `ExcelClaimReportBuilder` |
| Product | The complex result; different builders may produce unrelated types | `PdfDocument`, `ExcelWorkbook` (simple text stand-ins) |
| Director (optional) | Knows a recipe: which steps, in which order | `ReportDirector` |
| Client | Picks a builder, optionally a director, takes the result | `Program` / controller |

## 4. Implementation

### 4.1 Classic builder with a director

```csharp
namespace Reports;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }
public record ClaimRow(int ClaimId, string Patient, decimal Claimed, decimal Approved, ClaimStatus Status);

public interface IClaimReportBuilder
{
    void Reset();
    void SetTitle(string title);
    void AddHeader(string hospital, DateOnly month);
    void AddClaims(IEnumerable<ClaimRow> rows);
    void AddTotals();
    void AddFooter(string note);
}

public sealed class PdfClaimReportBuilder : IClaimReportBuilder
{
    private System.Text.StringBuilder _pdf = new();
    private decimal _total;

    public void Reset() { _pdf = new(); _total = 0; }
    public void SetTitle(string title) => _pdf.AppendLine($"%PDF Title: {title}");
    public void AddHeader(string hospital, DateOnly m) => _pdf.AppendLine($"[Logo] {hospital} - {m:MMMM yyyy}");
    public void AddClaims(IEnumerable<ClaimRow> rows)
    {
        foreach (var r in rows)
        {
            _pdf.AppendLine($"  {r.ClaimId}  {r.Patient,-12} {r.Approved,10:N0}");
            _total += r.Approved;
        }
    }
    public void AddTotals() => _pdf.AppendLine($"  TOTAL{"",14} {_total,10:N0}");
    public void AddFooter(string note) => _pdf.AppendLine($"-- {note} --");

    public string GetResult() { var result = _pdf.ToString(); Reset(); return result; }   // builder is reusable
}

public sealed class ExcelClaimReportBuilder : IClaimReportBuilder
{
    private List<string> _rows = [];
    public void Reset() => _rows = [];
    public void SetTitle(string title) => _rows.Add($"A1={title}");
    public void AddHeader(string hospital, DateOnly m) => _rows.Add($"A2={hospital}\tB2={m:yyyy-MM}");
    public void AddClaims(IEnumerable<ClaimRow> rows) =>
        _rows.AddRange(rows.Select(r => $"{r.ClaimId}\t{r.Patient}\t{r.Approved}"));
    public void AddTotals() => _rows.Add($"TOTAL\t\t=SUM(C3:C{_rows.Count})");
    public void AddFooter(string note) { }                       // Excel version ignores footers
    public IReadOnlyList<string> GetResult() { var r = _rows; Reset(); return r; }
}

// Director: reusable recipes
public sealed class ReportDirector
{
    public void BuildMonthlySettlement(IClaimReportBuilder b, string hospital, DateOnly month, IEnumerable<ClaimRow> rows)
    {
        b.Reset();
        b.SetTitle("Monthly settlement");
        b.AddHeader(hospital, month);
        b.AddClaims(rows.Where(r => r.Status is ClaimStatus.Approved or ClaimStatus.Settled));
        b.AddTotals();
        b.AddFooter("Generated by Claims Portal");
    }

    public void BuildQuickList(IClaimReportBuilder b, IEnumerable<ClaimRow> rows)
    {
        b.Reset();
        b.SetTitle("Claim list");
        b.AddClaims(rows);                                     // no header, totals or footer
    }
}

// Program.cs
ClaimRow[] rows =
[
    new(1001, "Ravi Kumar",  45_000, 40_000, ClaimStatus.Approved),
    new(1002, "Anita Desai", 20_000, 18_500, ClaimStatus.Settled),
    new(1003, "John Mathew", 12_000,      0, ClaimStatus.Rejected),
];

var director = new ReportDirector();
var pdf = new PdfClaimReportBuilder();
director.BuildMonthlySettlement(pdf, "City Care", new DateOnly(2026, 11, 1), rows);
Console.WriteLine(pdf.GetResult());
// %PDF Title: Monthly settlement
// [Logo] City Care - November 2026
//   1001  Ravi Kumar       40,000
//   1002  Anita Desai      18,500
//   TOTAL                  58,500
// -- Generated by Claims Portal --

var excel = new ExcelClaimReportBuilder();
director.BuildMonthlySettlement(excel, "City Care", new DateOnly(2026, 11, 1), rows);
Console.WriteLine(string.Join(Environment.NewLine, excel.GetResult()));
// A1=Monthly settlement
// A2=City Care    B2=2026-11
// 1001    Ravi Kumar     40000
// 1002    Anita Desai    18500
// TOTAL           =SUM(C3:C4)
```

Same recipe, two representations. `GetResult()` lives on the concrete builder because products of different builders need not share a type.

### 4.2 Fluent builder (most common in C#)

Each method returns the builder so calls chain; `Build()` validates and returns an immutable product.

```csharp
public sealed record ClaimReportOptions
{
    public required string Title { get; init; }
    public string? Hospital { get; init; }
    public DateOnly? From { get; init; }
    public DateOnly? To { get; init; }
    public IReadOnlySet<ClaimStatus> Statuses { get; init; } = new HashSet<ClaimStatus>();
    public string Format { get; init; } = "pdf";
    public bool IncludeTotals { get; init; } = true;
    public string? Watermark { get; init; }
}

public sealed class ClaimReportBuilder
{
    private string? _title;
    private string? _hospital;
    private DateOnly? _from, _to;
    private readonly HashSet<ClaimStatus> _statuses = [];
    private string _format = "pdf";
    private bool _totals = true;
    private string? _watermark;

    public static ClaimReportBuilder Create(string title) => new() { _title = title };

    public ClaimReportBuilder ForHospital(string hospital) { _hospital = hospital; return this; }
    public ClaimReportBuilder Between(DateOnly from, DateOnly to) { (_from, _to) = (from, to); return this; }
    public ClaimReportBuilder ForMonth(int year, int month)
    {
        var start = new DateOnly(year, month, 1);
        return Between(start, start.AddMonths(1).AddDays(-1));
    }
    public ClaimReportBuilder WithStatus(params ClaimStatus[] statuses) { _statuses.UnionWith(statuses); return this; }
    public ClaimReportBuilder AsExcel() { _format = "xlsx"; return this; }
    public ClaimReportBuilder AsPdf(string? watermark = null) { _format = "pdf"; _watermark = watermark; return this; }
    public ClaimReportBuilder WithoutTotals() { _totals = false; return this; }

    public ClaimReportOptions Build()
    {
        if (string.IsNullOrWhiteSpace(_title)) throw new InvalidOperationException("Title is required");
        if (_from > _to) throw new InvalidOperationException("From must be on or before To");
        if (_watermark is not null && _format != "pdf") throw new InvalidOperationException("Watermark is PDF only");

        return new ClaimReportOptions
        {
            Title = _title, Hospital = _hospital, From = _from, To = _to,
            Statuses = _statuses.ToHashSet(),          // copy: later builder changes don't leak into the product
            Format = _format, IncludeTotals = _totals, Watermark = _watermark
        };
    }
}

var options = ClaimReportBuilder.Create("Nov settlements")
    .ForHospital("City Care")
    .ForMonth(2026, 11)
    .WithStatus(ClaimStatus.Approved, ClaimStatus.Settled)
    .AsExcel()
    .Build();

Console.WriteLine($"{options.Title} | {options.Hospital} | {options.From:dd-MM} to {options.To:dd-MM} | {options.Format}");
// Nov settlements | City Care | 01-11 to 30-11 | xlsx
```

Compare with the telescoping call: every value now has a name, defaults need no `null` placeholders, and cross-field rules live in `Build()`.

## 5. Real-World Example: an `HttpRequest`-like Builder for a Payment Gateway

Calls to the payment gateway need a method, URL, auth header, idempotency key, JSON body and timeout. A builder makes the request readable and guarantees required parts. Here it is wired into DI with `IHttpClientFactory`.

```csharp
public sealed class GatewayRequestBuilder
{
    private HttpMethod _method = HttpMethod.Get;
    private string? _path;
    private readonly Dictionary<string, string> _headers = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, string> _query = [];
    private object? _body;

    public GatewayRequestBuilder Post(string path) { (_method, _path) = (HttpMethod.Post, path); return this; }
    public GatewayRequestBuilder Get(string path)  { (_method, _path) = (HttpMethod.Get, path);  return this; }
    public GatewayRequestBuilder WithQuery(string key, string value) { _query[key] = value; return this; }
    public GatewayRequestBuilder WithBearer(string token) => WithHeader("Authorization", $"Bearer {token}");
    public GatewayRequestBuilder WithIdempotencyKey(string key) => WithHeader("Idempotency-Key", key);
    public GatewayRequestBuilder WithHeader(string name, string value) { _headers[name] = value; return this; }
    public GatewayRequestBuilder WithJson(object body) { _body = body; return this; }

    public HttpRequestMessage Build()
    {
        if (_path is null) throw new InvalidOperationException("Call Get() or Post() first");
        if (_method == HttpMethod.Post && !_headers.ContainsKey("Idempotency-Key"))
            throw new InvalidOperationException("POST to the gateway requires an idempotency key");

        var url = _query.Count == 0 ? _path
            : $"{_path}?{string.Join('&', _query.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"))}";

        var request = new HttpRequestMessage(_method, url);
        foreach (var (name, value) in _headers) request.Headers.TryAddWithoutValidation(name, value);
        if (_body is not null) request.Content = JsonContent.Create(_body);
        return request;
    }
}

public sealed class RazorPayRefundClient(IHttpClientFactory httpFactory, IOptions<RazorPayOptions> options)
{
    public async Task<string> RefundAsync(string paymentId, decimal amountInr, CancellationToken ct = default)
    {
        using var request = new GatewayRequestBuilder()
            .Post($"payments/{paymentId}/refund")
            .WithBearer(options.Value.ApiKey)
            .WithIdempotencyKey($"refund-{paymentId}-{amountInr}")
            .WithJson(new { amount = (long)(amountInr * 100), currency = "INR" })   // paise
            .Build();

        using var response = await httpFactory.CreateClient("razorpay").SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadAsStringAsync(ct);
    }
}

// Program.cs
builder.Services.Configure<RazorPayOptions>(builder.Configuration.GetSection("RazorPay"));
builder.Services.AddHttpClient("razorpay", c => c.BaseAddress = new Uri("https://api.razorpay.example/v1/"));
builder.Services.AddScoped<RazorPayRefundClient>();
```

Builders are cheap, stateful, single-use objects: create them with `new` at the call site rather than registering them in DI (or register as transient if they need injected dependencies).

## 6. Variations

### 6.1 Step builder (enforcing order with interfaces)

A fluent builder can't stop a caller from calling `Build()` too early. A step builder returns a different interface after each step, so the compiler only offers the next valid step.

```csharp
public interface INeedPatient   { INeedHospital ForPatient(string name, string policyNo); }
public interface INeedHospital  { INeedAmount AtHospital(string hospital); }
public interface INeedAmount    { IOptionalSteps WithAmount(decimal amount); }
public interface IOptionalSteps
{
    IOptionalSteps WithDiagnosis(string code);
    IOptionalSteps Urgent();
    ClaimSubmission Submit();                       // Build() only reachable after required steps
}

public sealed record ClaimSubmission(string Patient, string PolicyNo, string Hospital,
                                     decimal Amount, string? Diagnosis, bool IsUrgent);

public sealed class ClaimSubmissionBuilder : INeedPatient, INeedHospital, INeedAmount, IOptionalSteps
{
    private string _patient = "", _policy = "", _hospital = "";
    private decimal _amount;
    private string? _diagnosis;
    private bool _urgent;

    private ClaimSubmissionBuilder() { }
    public static INeedPatient Start() => new ClaimSubmissionBuilder();

    public INeedHospital ForPatient(string name, string policyNo) { (_patient, _policy) = (name, policyNo); return this; }
    public INeedAmount AtHospital(string hospital) { _hospital = hospital; return this; }
    public IOptionalSteps WithAmount(decimal amount)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(amount);
        _amount = amount; return this;
    }
    public IOptionalSteps WithDiagnosis(string code) { _diagnosis = code; return this; }
    public IOptionalSteps Urgent() { _urgent = true; return this; }
    public ClaimSubmission Submit() => new(_patient, _policy, _hospital, _amount, _diagnosis, _urgent);
}

var submission = ClaimSubmissionBuilder.Start()
    .ForPatient("Ravi Kumar", "POL-778")
    .AtHospital("City Care")
    .WithAmount(45_000)
    .WithDiagnosis("K35.8")
    .Submit();
// ClaimSubmissionBuilder.Start().WithAmount(10);   // compile error: INeedPatient has no WithAmount
```

Use it for public SDK-style APIs where wrong ordering is a real risk; it costs one interface per step.

### 6.2 Test data builders

Tests need valid objects with sensible defaults, changing only what the test is about. The builder makes the intent of each test obvious and keeps tests compiling when `Claim` gains new required properties.

```csharp
public sealed class ClaimBuilder
{
    private int _id = 1001;
    private string _policy = "POL-778";
    private string _patient = "Ravi Kumar";
    private string _hospital = "City Care";
    private decimal _amount = 45_000;
    private decimal _approved;
    private ClaimStatus _status = ClaimStatus.Pending;

    public static ClaimBuilder Pending() => new();
    public static ClaimBuilder Approved(decimal approved = 40_000) =>
        new() { _status = ClaimStatus.Approved, _approved = approved };
    public static ClaimBuilder Rejected() => new() { _status = ClaimStatus.Rejected };

    public ClaimBuilder WithId(int id) { _id = id; return this; }
    public ClaimBuilder WithAmount(decimal amount) { _amount = amount; return this; }
    public ClaimBuilder ForPatient(string name) { _patient = name; return this; }
    public ClaimBuilder AtHospital(string hospital) { _hospital = hospital; return this; }

    public Claim Build() => new()
    {
        ClaimId = _id, PolicyNo = _policy, PatientName = _patient, HospitalName = _hospital,
        Amount = _amount, ApprovedAmount = _approved, Status = _status
    };

    public static implicit operator Claim(ClaimBuilder b) => b.Build();   // optional convenience
}

[Fact]
public void Small_pending_claims_are_auto_approved()
{
    var claim = ClaimBuilder.Pending().WithAmount(15000).Build();
    var result = new AutoApprovalRule(limit: 25_000).Evaluate(claim);
    Assert.True(result.AutoApproved);
}

[Fact]
public void Rejected_claims_cannot_be_settled()
{
    Claim claim = ClaimBuilder.Rejected();                           // implicit conversion
    Assert.Throws<InvalidOperationException>(() => claim.Settle());
}

// Many objects
var claims = Enumerable.Range(1, 5)
    .Select(i => ClaimBuilder.Pending().WithId(2000 + i).WithAmount(i * 10_000).Build())
    .ToList();
```

Libraries such as Bogus and AutoFixture generate random-but-valid data and pair well with builders.

### 6.3 Lightweight alternatives in modern C#

Often you don't need a builder class at all.

**Object initializers + `required` (C# 11+)**: named, optional, compiler-checked required members.

```csharp
public sealed class ClaimReportRequest
{
    public required string Title { get; init; }
    public required DateOnly From { get; init; }
    public required DateOnly To { get; init; }
    public string? Hospital { get; init; }
    public string Format { get; init; } = "pdf";
    public bool IncludeTotals { get; init; } = true;
}

var req = new ClaimReportRequest
{
    Title = "Nov settlements",
    From = new(2026, 11, 1),
    To = new(2026, 11, 30),
    Format = "xlsx"
};
// Omitting Title: error CS9035: Required member 'Title' must be set
```

**Records + `with` expressions**: start from a preset and change a few values non-destructively.

```csharp
public sealed record ExportSettings(string Format = "pdf", bool IncludeTotals = true,
                                    string? Watermark = null, int PageSize = 50)
{
    public static ExportSettings Default { get; } = new();
    public static ExportSettings Audit { get; } = new(Watermark: "CONFIDENTIAL", PageSize: 100);
}

var mine = ExportSettings.Audit with { Format = "xlsx", Watermark = null };
// ExportSettings { Format = xlsx, IncludeTotals = True, Watermark = , PageSize = 100 }
```

**Named and optional arguments**: `new ClaimReport(title: "Nov", includeTotals: false)` fixes readability for small cases.

| Need | Simplest tool |
| --- | --- |
| Few optional values, no cross-field validation | Object initializer + `required` / named arguments |
| Variants of a preset | Record + `with` |
| Cross-field validation, computed steps, immutable result | Fluent builder |
| Enforced order of required steps | Step builder |
| Same steps, different output formats | Classic builder + director |
| Readable test setup | Test data builder |

**Caveat:** object initializers can't run validation across properties at construction time (no hook after init). If invariants matter, use a constructor, a factory method or a builder's `Build()`.

### 6.4 Other variations

- **Generic / self-referencing builder** (`Builder<TSelf> where TSelf : Builder<TSelf>`) so derived builders keep fluent chaining.
- **Action-based configuration** (the ASP.NET Core style): `services.AddClaims(o => { o.AutoApproveLimit = 25_000; })` where the framework builds the options object.
- **Builder returning a `Result<T>`** instead of throwing, when invalid input is expected (user-driven report filters).

## 7. Where .NET Uses It

| Builder | What it builds |
| --- | --- |
| `StringBuilder` | A `string` from many appends without creating intermediate strings |
| `WebApplication.CreateBuilder(args)` -> `WebApplicationBuilder` | Configure `Services`, `Configuration`, `Logging`, then `Build()` a `WebApplication` |
| `Host.CreateApplicationBuilder()` / `HostBuilder` | A generic host for workers and console apps |
| `UriBuilder` | A `Uri` from scheme, host, port, path, query |
| `SqlConnectionStringBuilder`, `DbConnectionStringBuilder` | Safe connection strings (no injection via string concatenation) |
| EF Core `ModelBuilder` | The EF model, fluently: `modelBuilder.Entity<Claim>().HasKey(c => c.ClaimId)` |
| `ConfigurationBuilder` | An `IConfiguration` from JSON, env vars, secrets |
| `ImmutableArray.CreateBuilder<T>()`, `ImmutableList<T>.Builder` | Immutable collections built efficiently, then `ToImmutable()` |
| `IApplicationBuilder` (middleware pipeline), `IEndpointRouteBuilder` | The request pipeline and routes |
| `HttpClient` + `IHttpClientBuilder` (`AddHttpClient(...).AddStandardResilienceHandler()`) | Configured named/typed clients |
| `ResiliencePipelineBuilder` (Polly v8) | A retry / timeout / circuit-breaker pipeline |

```csharp
var sb = new StringBuilder();
sb.Append("Claim ").Append(1001).Append(" approved: ").AppendFormat("{0:N0}", 40_000);
Console.WriteLine(sb.ToString());                     // Claim 1001 approved: 40,000

var csb = new SqlConnectionStringBuilder
{
    DataSource = "sql01", InitialCatalog = "Claims", IntegratedSecurity = true, TrustServerCertificate = true
};
Console.WriteLine(csb.ConnectionString);
// Data Source=sql01;Initial Catalog=Claims;Integrated Security=True;Trust Server Certificate=True

var uri = new UriBuilder("https", "api.razorpay.example") { Path = "v1/payments", Query = "count=10" }.Uri;
Console.WriteLine(uri);                               // https://api.razorpay.example/v1/payments?count=10

var builder = WebApplication.CreateBuilder(args);     // the builder
builder.Services.AddScoped<IClaimRepository, SqlClaimRepository>();
var app = builder.Build();                            // the product

protected override void OnModelCreating(ModelBuilder modelBuilder) =>
    modelBuilder.Entity<Claim>(e =>
    {
        e.HasKey(c => c.ClaimId);
        e.Property(c => c.Amount).HasPrecision(18, 2);
        e.Property(c => c.Status).HasConversion<string>().HasMaxLength(20);
    });
```

## 8. When to Use and When Not To

**Use when**

- A constructor would need many parameters, especially optional ones or several of the same type.
- Construction needs validation across fields before the object exists.
- You want an immutable product but a convenient, incremental way to configure it.
- The same construction steps must produce different representations (PDF/Excel).
- Tests need readable, default-filled objects (test data builders).
- Building a public API where call-site readability matters (SDKs, configuration).

**Avoid when**

- The object has a handful of fields; an object initializer with `required` or a record is enough.
- The builder just mirrors every property with a setter and adds nothing (validation, defaults, presets).
- The object is a simple DTO bound by model binding or JSON.

**Pitfalls**

- **Forgetting `Build()`**: callers pass the builder around instead of the product; keep builder and product as distinct types.
- **Reusing a builder** after `Build()` and accidentally sharing mutable collections with the product; copy collections in `Build()` or reset the builder.
- **Validation in setters only**: cross-field rules belong in `Build()`.
- **Builders that duplicate the product** and drift out of sync when properties are added.
- **Thread safety**: builders are mutable, single-thread, single-use objects; never register one as a singleton.
- **Director overuse**: a director is only useful when there are several builders or reusable recipes.

## 9. Related Patterns

| Pattern | Difference / combination |
| --- | --- |
| Factory Method / Abstract Factory | Create objects in a single call; Builder constructs step by step and returns at the end. A builder can use an abstract factory for its parts. |
| Composite | Builders often assemble composite trees (a report with sections and sub-sections, a menu) |
| Fluent Interface | A style of API (chained methods); fluent builders use it, but LINQ is fluent without being a builder |
| Prototype | Alternative way to get a pre-configured object: clone and tweak (records + `with` is a prototype-like shortcut) |
| Template Method | The director's recipe resembles a template method over the builder's steps |
| Singleton | The *product* (e.g. `WebApplication`) may be a single instance; the builder itself never should be |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Builder separates step-by-step construction from the final object.
- Solves the telescoping-constructor problem: named steps, defaults, cross-field validation in `Build()`.
- Classic GoF: builder interface + concrete builders + optional director with reusable recipes.
- Fluent builders return `this`; step builders return interfaces to enforce order at compile time.
- Test data builders give readable tests with sensible defaults (`ClaimBuilder.Pending().WithAmount(15000).Build()`).
- For simple cases prefer object initializers with `required`, records with `with`, or named arguments.
- Builders are mutable and single-use; products are ideally immutable.
- .NET: `StringBuilder`, `WebApplicationBuilder`, `HostBuilder`, `UriBuilder`, `SqlConnectionStringBuilder`, EF Core `ModelBuilder`, `ConfigurationBuilder`.

**Cheat sheet**

```csharp
// Fluent builder
public sealed class ReportBuilder
{
    private string? _title; private DateOnly? _from, _to; private string _format = "pdf";
    public ReportBuilder Titled(string t) { _title = t; return this; }
    public ReportBuilder Between(DateOnly f, DateOnly t) { (_from, _to) = (f, t); return this; }
    public ReportBuilder AsExcel() { _format = "xlsx"; return this; }
    public ReportOptions Build() =>
        _title is null ? throw new InvalidOperationException("Title required")
        : _from > _to ? throw new InvalidOperationException("Bad range")
        : new ReportOptions(_title, _from, _to, _format);
}
var opts = new ReportBuilder().Titled("Nov").Between(new(2026, 11, 1), new(2026, 11, 30)).AsExcel().Build();

// Step builder: each step returns the next interface
public interface INeedPatient { INeedAmount ForPatient(string name); }
public interface INeedAmount  { IBuild WithAmount(decimal a); }
public interface IBuild       { ClaimSubmission Submit(); }

// Test data builder
var claim = ClaimBuilder.Pending().WithAmount(15000).Build();

// Lightweight alternatives
var req = new ClaimReportRequest { Title = "Nov", From = new(2026, 11, 1), To = new(2026, 11, 30) };   // required members
var audit = ExportSettings.Default with { Watermark = "CONFIDENTIAL" };                               // record with
```

**Checklist**

- [ ] Explain the telescoping-constructor problem with an example
- [ ] Implement a classic builder with two concrete builders and a director
- [ ] Write a fluent builder that validates across fields in `Build()`
- [ ] Write a step builder that makes `Build()` unreachable until required steps are done
- [ ] Write a test data builder with presets (`Pending()`, `Approved()`)
- [ ] Decide when `required` + object initializer or a record `with` is enough
- [ ] Name five builders in .NET and what they produce
- [ ] Explain why builders should not be singletons

**Interview questions (short answers)**

1. **What is the Builder pattern?** A creational pattern that constructs a complex object step by step and returns it at the end, separating construction from representation.
2. **What problem does it solve?** Telescoping constructors, unreadable parameter lists, and objects that need multi-step configuration or cross-field validation.
3. **What is the director's role?** It encapsulates a construction recipe (which steps, in what order) so it can be reused with different builders.
4. **Is the director required?** No; in most C# code the client calls the fluent builder directly.
5. **What is a fluent builder?** A builder whose methods return the builder itself, allowing chained calls ending in `Build()`.
6. **What is a step builder?** A builder that returns a different interface after each required step so the compiler enforces ordering and completeness.
7. **What is a test data builder?** A builder with valid defaults used in tests so each test only states the values it cares about.
8. **Builder vs Abstract Factory?** Abstract Factory creates families of objects in single calls; Builder assembles one complex object across several calls.
9. **When are `required` members or records enough?** When there are few values, sensible defaults and no cross-field validation; `required` gives compile-time enforcement and `with` gives easy variants.
10. **Why is `StringBuilder` a builder?** You append parts step by step to a mutable buffer and get the final immutable `string` from `ToString()`.
11. **Give ASP.NET Core builder examples.** `WebApplication.CreateBuilder` -> `Build()`, `IApplicationBuilder` for middleware, `IHttpClientBuilder`, EF Core `ModelBuilder`.
12. **Why prefer `SqlConnectionStringBuilder` over string concatenation?** It escapes values correctly, validates keys and prevents connection-string injection.
13. **Should a builder be reused?** Only if it resets or copies state on `Build()`; otherwise create a new builder per product.
14. **Should the product be mutable?** Ideally immutable; the builder is the mutable part.
