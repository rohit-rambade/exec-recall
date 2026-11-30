# Template Method

Define the fixed skeleton of an algorithm in a base class and let subclasses fill in (or optionally change) individual steps, without changing the order of the steps. Covers abstract steps vs hooks, a report generator and a claim import pipeline, the delegate-based alternative, and where .NET uses it.

## 1. Intent

**Template Method** defines the skeleton of an algorithm in a base-class method (the *template method*) and defers some steps to subclasses. Subclasses override specific steps but cannot change the overall sequence, because the template method itself is not virtual. The base class is in control: "I call you, you don't call me" (the Hollywood principle).

**Analogy:** a recipe card for any curry: heat oil, add the base, add the main ingredient, simmer, garnish. The order never changes; a paneer curry and a chicken curry just do "add the main ingredient" and "simmer" differently, and "garnish" is optional.

## 2. The Problem

Three report exporters written independently. Each one repeats loading, filtering and saving, and the order is copied by hand.

```csharp
public class PdfClaimReport
{
    public void Generate(DateOnly from, DateOnly to)
    {
        var claims = Db.LoadClaims();                                   // duplicated
        claims = claims.Where(c => c.Date >= from && c.Date <= to).ToList(); // duplicated
        var bytes = PdfLib.Render(claims);                             // varies
        File.WriteAllBytes($"claims-{from:yyyyMMdd}.pdf", bytes);      // duplicated
        Audit.Log("PDF report generated");                             // duplicated
    }
}

public class CsvClaimReport
{
    public void Generate(DateOnly from, DateOnly to)
    {
        var claims = Db.LoadClaims();
        // someone forgot the date filter here: bug
        var text = string.Join('\n', claims.Select(c => $"{c.ClaimId},{c.Amount}"));
        File.WriteAllText($"claims-{from:yyyyMMdd}.csv", text);
        // and forgot the audit log
    }
}
// ExcelClaimReport: a third copy of the same steps...
```

**Pain points**

- The algorithm (load, filter, format, export, audit) is duplicated in every class.
- Nothing enforces the order or that all steps happen; the CSV version silently skipped two.
- A change to the common part (for example a new audit rule) must be made in N places.

## 3. Structure

```mermaid
classDiagram
    class ReportGenerator {
        <<abstract>>
        +Generate(from, to) byte[]
        #LoadData() IReadOnlyList~Claim~
        #Filter(claims) IReadOnlyList~Claim~
        #Format(claims)* byte[]
        #FileExtension* string
        #OnGenerated(bytes) void
    }
    class PdfReportGenerator {
        #Format(claims) byte[]
        #FileExtension string
    }
    class CsvReportGenerator {
        #Format(claims) byte[]
        #FileExtension string
        #Filter(claims) IReadOnlyList~Claim~
    }
    class ExcelReportGenerator {
        #Format(claims) byte[]
        #FileExtension string
    }
    ReportGenerator <|-- PdfReportGenerator
    ReportGenerator <|-- CsvReportGenerator
    ReportGenerator <|-- ExcelReportGenerator
```

| Participant | Role | In our example |
| --- | --- | --- |
| Abstract class | Owns the template method and default steps | `ReportGenerator` |
| Template method | Non-virtual method that calls the steps in order | `Generate(from, to)` |
| Primitive operation (abstract step) | Step every subclass must implement | `Format`, `FileExtension` |
| Hook | Virtual step with a default (often empty) body | `Filter`, `OnGenerated` |
| Concrete class | Implements the abstract steps, optionally overrides hooks | `PdfReportGenerator`, `CsvReportGenerator`, `ExcelReportGenerator` |

## 4. Implementation

```csharp
namespace Patterns.TemplateMethod;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public record Claim(int ClaimId, string PatientName, string HospitalName,
                    decimal Amount, ClaimStatus Status, DateOnly Date);

public abstract class ReportGenerator
{
    // The TEMPLATE METHOD: public and NOT virtual, so the order cannot change.
    public byte[] Generate(DateOnly from, DateOnly to)
    {
        var all      = LoadData();                     // step 1 (default)
        var filtered = Filter(all, from, to);          // step 2 (hook)
        var bytes    = Format(filtered);               // step 3 (abstract)
        Console.WriteLine($"[{GetType().Name}] {filtered.Count} claims -> report.{FileExtension} ({bytes.Length} bytes)");
        OnGenerated(bytes);                            // step 4 (hook)
        return bytes;
    }

    // Default step: subclasses may override but usually don't.
    protected virtual IReadOnlyList<Claim> LoadData() =>
    [
        new(1001, "Ravi Kumar",  "City Care",  45_000m, ClaimStatus.Approved, new(2026, 11, 2)),
        new(1002, "Anita Desai", "Sunrise",    12_500m, ClaimStatus.Pending,  new(2026, 11, 9)),
        new(1003, "John Mathew", "City Care",  80_000m, ClaimStatus.Rejected, new(2026, 10, 15)),
    ];

    // Hook with a sensible default.
    protected virtual IReadOnlyList<Claim> Filter(IReadOnlyList<Claim> claims, DateOnly from, DateOnly to) =>
        claims.Where(c => c.Date >= from && c.Date <= to).ToList();

    // Abstract steps: every subclass MUST supply these.
    protected abstract byte[] Format(IReadOnlyList<Claim> claims);
    protected abstract string FileExtension { get; }

    // Empty hook: an optional extension point.
    protected virtual void OnGenerated(byte[] bytes) { }
}

public sealed class CsvReportGenerator : ReportGenerator
{
    protected override string FileExtension => "csv";

    protected override byte[] Format(IReadOnlyList<Claim> claims)
    {
        var lines = claims.Select(c => $"{c.ClaimId},{c.PatientName},{c.Amount},{c.Status}");
        return System.Text.Encoding.UTF8.GetBytes(string.Join('\n', ["Id,Patient,Amount,Status", .. lines]));
    }

    // Override the hook: CSV export excludes rejected claims.
    protected override IReadOnlyList<Claim> Filter(IReadOnlyList<Claim> claims, DateOnly from, DateOnly to) =>
        base.Filter(claims, from, to).Where(c => c.Status != ClaimStatus.Rejected).ToList();
}

public sealed class PdfReportGenerator : ReportGenerator
{
    protected override string FileExtension => "pdf";
    protected override byte[] Format(IReadOnlyList<Claim> claims) =>
        System.Text.Encoding.UTF8.GetBytes($"%PDF-fake {claims.Count} rows"); // real code: QuestPDF etc.

    protected override void OnGenerated(byte[] bytes) =>
        Console.WriteLine("  PDF hook: emailing report to claims-team@example.com");
}

public sealed class ExcelReportGenerator : ReportGenerator
{
    protected override string FileExtension => "xlsx";
    protected override byte[] Format(IReadOnlyList<Claim> claims) =>
        new byte[claims.Count * 100]; // real code: ClosedXML / EPPlus
}

// Program.cs
ReportGenerator[] generators = [new CsvReportGenerator(), new PdfReportGenerator(), new ExcelReportGenerator()];
foreach (var g in generators)
    g.Generate(new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 30));
```

```text
[CsvReportGenerator] 2 claims -> report.csv (86 bytes)
[PdfReportGenerator] 3 claims -> report.pdf (16 bytes)
  PDF hook: emailing report to claims-team@example.com
[ExcelReportGenerator] 3 claims -> report.xlsx (300 bytes)
```

**Key rules**

- The template method is **non-virtual** (C# methods are non-virtual by default, so just don't mark it `virtual`).
- Steps are `protected`: callers use `Generate`, never the steps directly.
- Keep the number of abstract steps small; too many makes subclasses painful to write.

### Abstract steps vs hooks

| | Abstract step | Hook |
| --- | --- | --- |
| Declared as | `protected abstract` | `protected virtual` with a body |
| Subclass must override? | Yes (compile error otherwise) | No |
| Default behaviour | None | Empty or sensible default |
| Use for | The part that genuinely varies | Optional extension points: `OnBefore...`, `OnAfter...`, `ShouldX()` |

A common hook form is a **boolean hook** that switches a step on or off:

```csharp
protected virtual bool ShouldAudit => true;   // subclass can return false
// in the template: if (ShouldAudit) audit.Log(...);
```

## 5. Real-World Example

**Claim import pipeline.** Each hospital sends claim files in its own format (CSV, fixed-width text, JSON). The pipeline is always: read the file, parse rows, validate, save, report. Only parsing (and sometimes validation) differs per hospital.

```csharp
namespace Claims.Import;

public record ImportedClaim(int ClaimId, string PolicyNo, string PatientName, decimal Amount);
public record ImportResult(string Hospital, int Imported, int Rejected, IReadOnlyList<string> Errors);

public abstract class ClaimImporter(IClaimRepository repo, ILogger logger)
{
    public abstract string HospitalCode { get; }

    // Template method
    public async Task<ImportResult> ImportAsync(Stream file, CancellationToken ct = default)
    {
        using var reader = new StreamReader(file);
        var raw = await reader.ReadToEndAsync(ct);

        var rows   = Parse(raw);                              // abstract
        var errors = new List<string>();
        var valid  = new List<ImportedClaim>();

        foreach (var row in rows)
        {
            var error = Validate(row);                        // hook with default rules
            if (error is null) valid.Add(row); else errors.Add($"{row.ClaimId}: {error}");
        }

        await repo.AddRangeAsync(valid, ct);                  // fixed step
        await OnImportedAsync(valid, ct);                     // hook
        logger.LogInformation("{Hospital}: imported {Ok}, rejected {Bad}", HospitalCode, valid.Count, errors.Count);
        return new ImportResult(HospitalCode, valid.Count, errors.Count, errors);
    }

    protected abstract IEnumerable<ImportedClaim> Parse(string raw);

    protected virtual string? Validate(ImportedClaim c) => c switch
    {
        { Amount: <= 0 }                                    => "amount must be positive",
        { PolicyNo: null or "" }                            => "policy number missing",
        _                                                   => null
    };

    protected virtual Task OnImportedAsync(IReadOnlyList<ImportedClaim> claims, CancellationToken ct) => Task.CompletedTask;
}

public sealed class CityCareCsvImporter(IClaimRepository repo, ILogger<CityCareCsvImporter> log)
    : ClaimImporter(repo, log)
{
    public override string HospitalCode => "CITYCARE";

    protected override IEnumerable<ImportedClaim> Parse(string raw) =>
        raw.Split('\n', StringSplitOptions.RemoveEmptyEntries).Skip(1)
           .Select(line => line.Split(','))
           .Select(p => new ImportedClaim(int.Parse(p[0]), p[1], p[2], decimal.Parse(p[3])));
}

public sealed class SunriseJsonImporter(IClaimRepository repo, ILogger<SunriseJsonImporter> log)
    : ClaimImporter(repo, log)
{
    public override string HospitalCode => "SUNRISE";

    protected override IEnumerable<ImportedClaim> Parse(string raw) =>
        System.Text.Json.JsonSerializer.Deserialize<List<ImportedClaim>>(raw,
            System.Text.Json.JsonSerializerOptions.Web) ?? [];

    // Sunrise has a contractual cap: extra validation on top of the defaults.
    protected override string? Validate(ImportedClaim c) =>
        base.Validate(c) ?? (c.Amount > 500_000m ? "above Sunrise cap of 5,00,000" : null);
}
```

**Wiring into ASP.NET Core:** register each importer under the base type and pick by hospital code.

```csharp
builder.Services.AddScoped<IClaimRepository, EfClaimRepository>();
builder.Services.AddScoped<ClaimImporter, CityCareCsvImporter>();
builder.Services.AddScoped<ClaimImporter, SunriseJsonImporter>();

app.MapPost("/imports/{hospital}", async (string hospital, IFormFile file,
                                          IEnumerable<ClaimImporter> importers, CancellationToken ct) =>
{
    var importer = importers.FirstOrDefault(i => i.HospitalCode.Equals(hospital, StringComparison.OrdinalIgnoreCase));
    if (importer is null) return Results.NotFound($"No importer for {hospital}");

    await using var stream = file.OpenReadStream();
    return Results.Ok(await importer.ImportAsync(stream, ct));
}).DisableAntiforgery();
```

```json
{ "hospital": "SUNRISE", "imported": 41, "rejected": 2,
  "errors": ["1088: above Sunrise cap of 5,00,000", "1091: policy number missing"] }
```

Adding a new hospital = one new subclass with a `Parse` method. The read/validate/save/log sequence is guaranteed identical for every hospital.

## 6. Variations

### Functional alternative with delegates

When the "subclass" would only override one or two small steps, pass the steps as delegates instead of inheriting. This is really a move towards Strategy (composition).

```csharp
public sealed class DelegateReportGenerator(
    Func<IReadOnlyList<Claim>, byte[]> format,
    string extension,
    Action<byte[]>? onGenerated = null)
{
    public byte[] Generate(IReadOnlyList<Claim> claims)
    {
        var bytes = format(claims);                   // the varying step
        Console.WriteLine($"{claims.Count} claims -> report.{extension}");
        onGenerated?.Invoke(bytes);                   // optional hook
        return bytes;
    }
}

var csv = new DelegateReportGenerator(
    claims => System.Text.Encoding.UTF8.GetBytes(string.Join('\n', claims.Select(c => c.ClaimId))),
    "csv");
```

### Generic template method

The skeleton can be generic when the data type varies too:

```csharp
public abstract class Exporter<T>
{
    public string Export(IEnumerable<T> items) => Header() + string.Concat(items.Select(Row)) + Footer();
    protected virtual string Header() => "";
    protected abstract string Row(T item);
    protected virtual string Footer() => "";
}
```

### Async template method

Use `Task`-returning steps and `ValueTask` for hooks that are usually synchronous (`OnImportedAsync` above). Pass the `CancellationToken` down to every step.

### Template Method vs Strategy

| | Template Method | Strategy |
| --- | --- | --- |
| Mechanism | Inheritance (override steps) | Composition (inject an object/delegate) |
| What varies | Parts of an algorithm | The whole algorithm |
| Bound | Compile time (choice of subclass) | Run time (swap the strategy) |
| Code reuse | Shared steps live in the base class | Shared code must be put elsewhere |
| Coupling | Subclass tightly coupled to base class | Loose; strategy knows nothing of the context |
| Number of types | One subclass per variant | One strategy per variant, context stays one class |
| Testing | Test through the base class | Test each strategy in isolation |

Rule of thumb: if the variants share most of the steps and differ in one or two, Template Method is concise. If you find yourself combining variants (PDF + no-filter + email hook) and creating a class explosion, switch to Strategy.

## 7. Where .NET Uses It

| Type | Template method / skeleton | Steps you override |
| --- | --- | --- |
| `BackgroundService` | `StartAsync`/`StopAsync` manage the task and cancellation | `ExecuteAsync(CancellationToken)` (abstract) |
| `Stream` | `CopyTo`, `ReadAsync` defaults, `ReadByte`, `Dispose` pattern | `Read`, `Write`, `Seek`, `Flush`, `Length` (abstract); `Dispose(bool)` (hook) |
| `ControllerBase` / `Controller` | MVC pipeline calls action filters around actions | `OnActionExecuting`, `OnActionExecuted` on `Controller` (hooks) |
| `DbContext` | Model building, configuration on first use | `OnModelCreating`, `OnConfiguring`, `ConfigureConventions` (hooks) |
| `AuthenticationHandler<TOptions>` | `AuthenticateAsync` handles caching, results, events | `HandleAuthenticateAsync` (abstract), `HandleChallengeAsync`, `HandleForbiddenAsync` (hooks) |
| `JsonConverter<T>` | Serializer calls it while walking the graph | `Read`, `Write` |
| `ValidationAttribute` | `GetValidationResult` builds the result | `IsValid(object?, ValidationContext)` |

```csharp
// BackgroundService: StartAsync is the template, ExecuteAsync is the step.
public sealed class ClaimSettlementWorker(ILogger<ClaimSettlementWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        while (await timer.WaitForNextTickAsync(stoppingToken))
            log.LogInformation("Settling approved claims...");
    }
}

// AuthenticationHandler: the base handles everything except "how do I read the credential".
public sealed class ApiKeyHandler(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e)
    : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Api-Key", out var key) || key != "dev-key")
            return Task.FromResult(AuthenticateResult.Fail("Invalid key"));

        var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Name, "partner")], Scheme.Name));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
    }
}

// DbContext: OnModelCreating is a hook called once while the model is built.
public sealed class ClaimsDb(DbContextOptions<ClaimsDb> options) : DbContext(options)
{
    protected override void OnModelCreating(ModelBuilder b) =>
        b.Entity<ClaimEntity>().Property(c => c.Amount).HasPrecision(18, 2);
}
```

(Note: `Claim` in the handler is `System.Security.Claims.Claim`, not the insurance claim.)

## 8. When to Use and When Not To

**Use when**

- Several classes run the same algorithm with only some steps different.
- You must guarantee an order or invariant (always validate before save, always audit).
- You are writing a framework base class with extension points (hooks) for users.

**Avoid when**

- Variants need to be combined or swapped at run time: use Strategy.
- The base class would need many abstract steps; subclasses become fill-in-the-blanks forms.
- The hierarchy is already deep; another layer of inheritance makes it brittle.
- A simple delegate parameter would do.

**Pitfalls**

- Making the template method `virtual`: a subclass can then reorder or skip steps.
- Calling `virtual` steps from the base **constructor**: the subclass constructor has not run yet, so its fields are uninitialised.
- Forgetting to call `base.Step()` when a hook override should extend, not replace, the default (see `SunriseJsonImporter.Validate`).
- Fragile base class: changing the order of steps in the base can break subclasses that relied on the old order.
- Liskov violations: a subclass that throws `NotSupportedException` from a required step is a sign the hierarchy is wrong.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Strategy | Same goal (vary behaviour), but by composition; Template Method varies part of an algorithm via inheritance. See the Strategy page. |
| Factory Method | Often *is* one step of a template method (`protected abstract IExporter CreateExporter()`). See the Factory Method page. |
| Hooks / Observer | Hooks are single-subscriber extension points; Observer allows many subscribers at run time. |
| Decorator | Adds behaviour around an object by wrapping; Template Method adds it by subclassing. |
| Chain of Responsibility / pipelines | ASP.NET Core middleware is a composed pipeline: the modern, composition-based cousin of a fixed template. |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The base class owns the algorithm; subclasses supply steps.
- Template method: public, non-virtual. Steps: `protected abstract` (required) or `protected virtual` (hooks).
- Hollywood principle: the base calls the subclass, not the other way round.
- Inheritance-based, so compile-time and tightly coupled; prefer Strategy/delegates when you need run-time flexibility.
- Very common in frameworks: `BackgroundService`, `Stream`, `DbContext`, `AuthenticationHandler<T>`.
- Never call virtual steps from a constructor.

**Cheat sheet**

```csharp
public abstract class Pipeline
{
    public void Run()                     // template method: not virtual
    {
        var data = Load();
        if (ShouldValidate) Validate(data);
        Process(data);                    // required step
        OnCompleted();                    // hook
    }
    protected virtual string Load() => "data";       // default step
    protected virtual bool ShouldValidate => true;    // boolean hook
    protected virtual void Validate(string d) { }     // hook
    protected abstract void Process(string d);        // abstract step
    protected virtual void OnCompleted() { }          // empty hook
}

public sealed class CsvPipeline : Pipeline
{
    protected override void Process(string d) => Console.WriteLine($"CSV: {d}");
}
```

**Checklist**

- [ ] Explain Template Method and the Hollywood principle
- [ ] Write a base class with a non-virtual template method, abstract steps and hooks
- [ ] Explain the difference between an abstract step and a hook
- [ ] Build the report generator (PDF/CSV/Excel) from memory
- [ ] Override a hook and correctly call `base`
- [ ] Rewrite a template method as a delegate/Strategy version
- [ ] Compare Template Method and Strategy in a table
- [ ] Name four .NET types that use the pattern
- [ ] Explain why virtual calls in constructors are dangerous

**Interview questions (short answers)**

1. **What is the Template Method pattern?** A base-class method that defines an algorithm's fixed steps and lets subclasses override some of them.
2. **Why should the template method not be virtual?** So subclasses cannot change the order or skip steps; the base guarantees the algorithm.
3. **What is a hook?** A virtual step with a default (often empty) implementation that subclasses may override.
4. **Abstract step vs hook?** Abstract steps must be implemented; hooks are optional.
5. **What is the Hollywood principle?** "Don't call us, we'll call you": the framework/base class calls your code.
6. **Template Method vs Strategy?** Template Method uses inheritance to vary steps at compile time; Strategy uses composition to swap the whole algorithm at run time.
7. **What is a downside of Template Method?** Tight coupling to the base class, fragile base class problem, and class explosion when variants combine.
8. **Give a .NET example.** `BackgroundService.ExecuteAsync`, `Stream.Read/Write`, `DbContext.OnModelCreating`, `AuthenticationHandler<T>.HandleAuthenticateAsync`.
9. **Why is calling a virtual step from the base constructor risky?** The override runs before the subclass constructor, so subclass fields are not yet set.
10. **How do you implement it without inheritance?** Pass the varying steps as delegates (`Func<>`/`Action<>`) or strategy objects.
11. **How does Factory Method relate?** A factory method is frequently one of the steps called by a template method.
12. **Should steps be public?** No, `protected`; clients call only the template method.
13. **How do you make a step optional?** Make it a virtual hook, or add a boolean hook like `ShouldValidate`.
14. **Is ASP.NET Core middleware a template method?** Not really; it is a composed pipeline (Chain of Responsibility). Template Method is a fixed, inheritance-based skeleton.
