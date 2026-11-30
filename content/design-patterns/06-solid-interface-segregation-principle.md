# SOLID: Interface Segregation Principle

The "I" in SOLID: clients should not be forced to depend on methods they don't use. This page splits fat claim and document interfaces into role interfaces, builds generic read/write repositories, looks at how the .NET collection interfaces apply ISP, shows the testing benefit and warns against going too far.

## 1. Definition

> Clients should not be forced to depend upon interfaces that they do not use. (Robert C. Martin)

Two sides of the same rule:

- **Implementers** shouldn't have to write members that make no sense for them (empty bodies, `throw new NotSupportedException()`).
- **Consumers** shouldn't depend on members they never call, because every extra member is a reason for them to recompile, re-test or be mocked.

**Analogy:** a TV remote with 60 buttons when you only use power, volume and channel. A hotel gives guests a simple remote; the technician gets the full service remote. Same TV, different interfaces for different clients.

**Key idea: role interfaces.** Design interfaces around **what a client needs** (a role), not around **everything a class can do** (a header interface). One class can implement many roles.

| Header interface (avoid) | Role interfaces (prefer) |
| --- | --- |
| Mirrors every public method of one class | Each describes one client's need |
| `IClaimService` with 25 methods | `IClaimReader`, `IClaimApprover`, `IClaimExporter` |
| Every consumer depends on all of it | Each consumer depends on a slice |

**Why it matters**

- Smaller blast radius: changing an export method doesn't affect code that only reads claims.
- Honest implementations: no fake members, so fewer Liskov violations.
- Easier testing: mocks only need to set up a few members.
- Clearer intent: a constructor taking `IClaimReader` tells you the class never writes.

## 2. The Problem: Fat Interfaces

### A fat claim repository

```csharp
namespace Claims.Before;

public interface IClaimRepository
{
    Task<Claim?> GetAsync(int claimId);
    Task<IReadOnlyList<Claim>> SearchAsync(string? patientName, ClaimStatus? status);
    Task AddAsync(Claim claim);
    Task UpdateAsync(Claim claim);
    Task DeleteAsync(int claimId);
    Task<byte[]> ExportToExcelAsync(DateOnly from, DateOnly to);
    Task<decimal> GetTotalPaidAsync(string hospitalName, int year);
    Task ArchiveOlderThanAsync(DateOnly cutoff);
    Task BulkImportAsync(Stream csv);
}
```

The consumers each use a sliver:

| Consumer | Uses |
| --- | --- |
| `ClaimStatusEndpoint` (patient portal) | `GetAsync` |
| `ClaimApprovalService` | `GetAsync`, `UpdateAsync` |
| `FinanceDashboard` | `GetTotalPaidAsync` |
| `MonthlyReportJob` | `ExportToExcelAsync` |
| `ArchivalJob` | `ArchiveOlderThanAsync` |

Yet all of them depend on all nine members. And when the team adds a cached read model for the patient portal:

```csharp
public sealed class CachedClaimLookup(IMemoryCache cache, IClaimRepository inner) : IClaimRepository
{
    public Task<Claim?> GetAsync(int id) =>
        cache.GetOrCreateAsync(id, _ => inner.GetAsync(id));

    public Task<IReadOnlyList<Claim>> SearchAsync(string? n, ClaimStatus? s) => throw new NotSupportedException();
    public Task AddAsync(Claim c) => throw new NotSupportedException();
    public Task UpdateAsync(Claim c) => throw new NotSupportedException();
    public Task DeleteAsync(int id) => throw new NotSupportedException();
    public Task<byte[]> ExportToExcelAsync(DateOnly f, DateOnly t) => throw new NotSupportedException();
    public Task<decimal> GetTotalPaidAsync(string h, int y) => throw new NotSupportedException();
    public Task ArchiveOlderThanAsync(DateOnly c) => throw new NotSupportedException();
    public Task BulkImportAsync(Stream csv) => throw new NotSupportedException();
}
```

Eight lies to tell the compiler, each a Liskov violation waiting to crash.

### A fat document processor

```csharp
public interface IDocumentProcessor
{
    byte[] Render(Report report);
    void Print(byte[] document, string printerName);
    void Email(byte[] document, string to);
    string ExtractText(byte[] document);     // OCR
    byte[] Sign(byte[] document, X509Certificate2 cert);
    byte[] Encrypt(byte[] document, string password);
}

public sealed class CsvExporter : IDocumentProcessor
{
    public byte[] Render(Report r) => /* real work */ [];
    public void Print(byte[] d, string p) => throw new NotSupportedException();     // who prints CSV?
    public void Email(byte[] d, string to) => throw new NotSupportedException();
    public string ExtractText(byte[] d) => Encoding.UTF8.GetString(d);
    public byte[] Sign(byte[] d, X509Certificate2 c) => throw new NotSupportedException();
    public byte[] Encrypt(byte[] d, string pwd) => throw new NotSupportedException();
}
```

**Pain, summarised**

- Empty or throwing implementations (LSP violations).
- A new member added for one consumer forces changes to every implementer and every mock.
- Consumers have access to operations they should never use (the patient portal could call `DeleteAsync`).
- Mocks in tests need setups for irrelevant members, or strict mocks fail.
- The interface hides the real dependencies of each class.

## 3. Splitting into Role Interfaces

### The claim repository

Group members by the **client** that uses them.

```csharp
namespace Claims;

public interface IClaimReader
{
    Task<Claim?> GetAsync(int claimId, CancellationToken ct = default);
    Task<IReadOnlyList<Claim>> SearchAsync(string? patientName, ClaimStatus? status, CancellationToken ct = default);
}

public interface IClaimWriter
{
    Task AddAsync(Claim claim, CancellationToken ct = default);
    Task UpdateAsync(Claim claim, CancellationToken ct = default);
}

public interface IClaimStatistics
{
    Task<decimal> GetTotalPaidAsync(string hospitalName, int year, CancellationToken ct = default);
}

public interface IClaimExporter
{
    Task<byte[]> ExportToExcelAsync(DateOnly from, DateOnly to, CancellationToken ct = default);
}

public interface IClaimArchiver
{
    Task ArchiveOlderThanAsync(DateOnly cutoff, CancellationToken ct = default);
}
```

One class can still implement several roles; consumers see only their slice.

```csharp
public sealed class EfClaimRepository(ClaimsDbContext db) : IClaimReader, IClaimWriter, IClaimStatistics
{
    public Task<Claim?> GetAsync(int id, CancellationToken ct = default) =>
        db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);

    public async Task<IReadOnlyList<Claim>> SearchAsync(string? name, ClaimStatus? status, CancellationToken ct = default) =>
        await db.Claims
            .Where(c => name == null || c.PatientName.Contains(name))
            .Where(c => status == null || c.Status == status)
            .ToListAsync(ct);

    public async Task AddAsync(Claim c, CancellationToken ct = default) { db.Claims.Add(c); await db.SaveChangesAsync(ct); }
    public async Task UpdateAsync(Claim c, CancellationToken ct = default) { db.Claims.Update(c); await db.SaveChangesAsync(ct); }

    public Task<decimal> GetTotalPaidAsync(string hospital, int year, CancellationToken ct = default) =>
        db.Claims.Where(c => c.HospitalName == hospital && c.Status == ClaimStatus.Settled && c.SettledOn!.Value.Year == year)
                 .SumAsync(c => c.ApprovedAmount, ct);
}

// The cache now implements only what it really does
public sealed class CachedClaimReader(IMemoryCache cache, EfClaimRepository inner) : IClaimReader
{
    public async Task<Claim?> GetAsync(int id, CancellationToken ct = default) =>
        await cache.GetOrCreateAsync($"claim:{id}", e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5);
            return inner.GetAsync(id, ct);
        });

    public Task<IReadOnlyList<Claim>> SearchAsync(string? n, ClaimStatus? s, CancellationToken ct = default) =>
        inner.SearchAsync(n, s, ct);
}
```

Consumers declare exactly what they need:

```csharp
public sealed class ClaimApprovalService(IClaimReader reader, IClaimWriter writer)
{
    public async Task ApproveAsync(int id, decimal amount, CancellationToken ct = default)
    {
        var claim = await reader.GetAsync(id, ct) ?? throw new KeyNotFoundException($"Claim {id}");
        claim.Approve(amount);
        await writer.UpdateAsync(claim, ct);
    }
}

public sealed class FinanceDashboard(IClaimStatistics stats)
{
    public Task<decimal> CityCarePaidThisYear() => stats.GetTotalPaidAsync("City Care", DateTime.Today.Year);
}
```

**DI: one instance behind several interfaces.** Register the concrete type once, then forward each role to it so they share the same scoped instance (and `DbContext`).

```csharp
builder.Services.AddScoped<EfClaimRepository>();
builder.Services.AddScoped<IClaimWriter>(sp => sp.GetRequiredService<EfClaimRepository>());
builder.Services.AddScoped<IClaimStatistics>(sp => sp.GetRequiredService<EfClaimRepository>());
builder.Services.AddScoped<IClaimReader, CachedClaimReader>();   // reads go through the cache
builder.Services.AddScoped<IClaimExporter, ExcelClaimExporter>();
builder.Services.AddScoped<IClaimArchiver, SqlClaimArchiver>();
```

The patient portal now physically can't delete a claim: it only receives `IClaimReader`.

### The document processor

```csharp
public interface IReportRenderer   { string Format { get; } byte[] Render(Report report); }
public interface IDocumentPrinter  { void Print(byte[] document, string printerName); }
public interface IDocumentSender   { Task SendAsync(byte[] document, string fileName, string to); }
public interface IDocumentSigner   { byte[] Sign(byte[] document, X509Certificate2 cert); }
public interface ITextExtractor    { string ExtractText(byte[] document); }

public sealed class CsvRenderer : IReportRenderer, ITextExtractor
{
    public string Format => "csv";
    public byte[] Render(Report r) => Encoding.UTF8.GetBytes(string.Join('\n', r.Rows.Select(row => string.Join(',', row))));
    public string ExtractText(byte[] d) => Encoding.UTF8.GetString(d);
}

public sealed class PdfRenderer : IReportRenderer, IDocumentSigner
{
    public string Format => "pdf";
    public byte[] Render(Report r) => /* PDF library */ [];
    public byte[] Sign(byte[] d, X509Certificate2 cert) => /* digital signature */ d;
}

// Workflow composed from roles: each step is optional and honest
public sealed class MonthlyClaimsReportJob(
    IEnumerable<IReportRenderer> renderers,
    IDocumentSender sender)
{
    public async Task RunAsync(Report report, string format, string to)
    {
        var renderer = renderers.Single(r => r.Format == format);
        var bytes = renderer.Render(report);
        if (renderer is IDocumentSigner signer)                       // capability check by role
            bytes = signer.Sign(bytes, LoadCert());
        await sender.SendAsync(bytes, $"claims-{DateTime.Today:yyyy-MM}.{format}", to);
    }

    private static X509Certificate2 LoadCert() => throw new NotImplementedException("load from Key Vault");
}
```

## 4. Generic Read and Write Repositories

A common .NET shape that applies ISP (and fits CQRS): separate read and write contracts for any entity.

```csharp
namespace Shared.Data;

public interface IEntity { int Id { get; } }

public interface IReadRepository<T> where T : class, IEntity
{
    Task<T?> GetByIdAsync(int id, CancellationToken ct = default);
    Task<IReadOnlyList<T>> ListAsync(Expression<Func<T, bool>>? filter = null, CancellationToken ct = default);
    Task<int> CountAsync(Expression<Func<T, bool>>? filter = null, CancellationToken ct = default);
}

public interface IWriteRepository<T> where T : class, IEntity
{
    void Add(T entity);
    void Remove(T entity);
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}

public interface IRepository<T> : IReadRepository<T>, IWriteRepository<T> where T : class, IEntity { }   // both sides in one
```

```csharp
public sealed class EfRepository<T>(AppDbContext db) : IRepository<T> where T : class, IEntity
{
    private readonly DbSet<T> _set = db.Set<T>();

    public Task<T?> GetByIdAsync(int id, CancellationToken ct = default) =>
        _set.FirstOrDefaultAsync(e => e.Id == id, ct);

    public async Task<IReadOnlyList<T>> ListAsync(Expression<Func<T, bool>>? filter = null, CancellationToken ct = default) =>
        await (filter is null ? _set : _set.Where(filter)).AsNoTracking().ToListAsync(ct);

    public Task<int> CountAsync(Expression<Func<T, bool>>? filter = null, CancellationToken ct = default) =>
        filter is null ? _set.CountAsync(ct) : _set.CountAsync(filter, ct);

    public void Add(T entity) => _set.Add(entity);
    public void Remove(T entity) => _set.Remove(entity);
    public Task<int> SaveChangesAsync(CancellationToken ct = default) => db.SaveChangesAsync(ct);
}
```

```csharp
// Open generic registrations: one line covers every entity
builder.Services.AddScoped(typeof(EfRepository<>));
builder.Services.AddScoped(typeof(IRepository<>), typeof(EfRepository<>));
builder.Services.AddScoped(typeof(IReadRepository<>), typeof(EfRepository<>));
builder.Services.AddScoped(typeof(IWriteRepository<>), typeof(EfRepository<>));

// A query handler can only read; a command handler gets the write side
public sealed class GetDoctorsHandler(IReadRepository<Doctor> doctors) { /* ... */ }
public sealed class BookAppointmentHandler(IReadRepository<Doctor> doctors, IWriteRepository<Appointment> appts) { /* ... */ }
```

**Trade-off:** generic repositories over EF Core are debated (`DbContext` already is a Unit of Work + repositories). If you use them, the read/write split is the ISP-friendly version. Specific role interfaces (`IClaimStatistics`) are still needed for queries that don't fit a generic shape.

## 5. ISP in .NET: Collection Interfaces

The collection hierarchy is a ladder of increasingly capable interfaces. Ask for the **lowest rung** your method needs.

```mermaid
classDiagram
    IEnumerable~T~ <|-- IReadOnlyCollection~T~
    IEnumerable~T~ <|-- ICollection~T~
    IReadOnlyCollection~T~ <|-- IReadOnlyList~T~
    ICollection~T~ <|-- IList~T~
    class IEnumerable~T~ { GetEnumerator() }
    class IReadOnlyCollection~T~ { Count }
    class IReadOnlyList~T~ { this[int] }
    class ICollection~T~ { Count, Add, Remove, Clear, Contains, IsReadOnly }
    class IList~T~ { this[int] get/set, Insert, RemoveAt, IndexOf }
```

| Interface | Gives you | Ask for it when |
| --- | --- | --- |
| `IEnumerable<T>` | Iterate once, LINQ | You only loop or query (may be lazy, maybe single-pass) |
| `IReadOnlyCollection<T>` | + `Count` | You need the size and iterate, no index |
| `IReadOnlyList<T>` | + indexer | You need random access, no changes |
| `ICollection<T>` | + `Add`, `Remove`, `Clear` | You must modify the collection |
| `IList<T>` | + `Insert`, `RemoveAt`, indexer set | You need positional changes |

```csharp
// Too demanding: caller must build a List even if they have an array
public decimal Total(List<Claim> claims) => claims.Sum(c => c.Amount);

// ISP-friendly: accepts List, array, ImmutableArray, HashSet, query results...
public decimal Total(IEnumerable<Claim> claims) => claims.Sum(c => c.Amount);

// Needs Count and index but promises not to modify
public Claim Median(IReadOnlyList<Claim> sorted) => sorted[sorted.Count / 2];

// Return types: return the specific read-only view you can promise
public IReadOnlyList<Claim> Pending() => [.. _claims.Where(c => c.Status == ClaimStatus.Pending)];
```

**Guideline:** accept the most general type you need (parameters); return the most specific type you are willing to commit to, preferably read-only.

**Other BCL examples of segregated interfaces**

| Small interface | Single role |
| --- | --- |
| `IDisposable` / `IAsyncDisposable` | Release resources |
| `IComparable<T>` / `IComparer<T>` | Ordering |
| `IEquatable<T>` / `IEqualityComparer<T>` | Equality |
| `IFormattable`, `ISpanFormattable` | Formatting |
| `IProgress<T>` | Report progress |
| `IObservable<T>` / `IObserver<T>` | Push notifications |
| `ILogger` vs `ILoggerFactory` vs `ILoggerProvider` | Write logs vs create loggers vs plug in sinks |
| `IOptions<T>` vs `IOptionsSnapshot<T>` vs `IOptionsMonitor<T>` | Different consumer needs for config |
| `IHttpClientFactory` | Create clients only |
| `IHostedService` | Start/stop only |

**Counter-example:** `Stream` is one wide abstract class with `CanRead`/`CanWrite`/`CanSeek` flags; see the Liskov Substitution page for why this is awkward.

## 6. ISP and Testing

Narrow interfaces make tests smaller and more focused.

**With the fat interface:**

```csharp
var repo = new Mock<IClaimRepository>(MockBehavior.Strict);
repo.Setup(r => r.GetAsync(1001)).ReturnsAsync(seedClaim);
repo.Setup(r => r.UpdateAsync(It.IsAny<Claim>())).Returns(Task.CompletedTask);
// What does ClaimApprovalService touch? You must read its code to find out.
// Hand-written fakes must implement all nine members.
```

**With role interfaces**, the constructor is the documentation, and a hand-written fake is a few lines:

```csharp
public sealed class FakeClaimStore : IClaimReader, IClaimWriter
{
    public Dictionary<int, Claim> Items { get; } = [];
    public Task<Claim?> GetAsync(int id, CancellationToken ct = default) => Task.FromResult(Items.GetValueOrDefault(id));
    public Task<IReadOnlyList<Claim>> SearchAsync(string? n, ClaimStatus? s, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<Claim>>([.. Items.Values]);
    public Task AddAsync(Claim c, CancellationToken ct = default) { Items[c.ClaimId] = c; return Task.CompletedTask; }
    public Task UpdateAsync(Claim c, CancellationToken ct = default) { Items[c.ClaimId] = c; return Task.CompletedTask; }
}

[Fact]
public async Task Approve_sets_status_and_amount()
{
    var store = new FakeClaimStore();
    store.Items[1001] = new Claim(1001, "POL-778", "Ravi Kumar", "City Care", 45_000);
    var sut = new ClaimApprovalService(store, store);

    await sut.ApproveAsync(1001, 40_000);

    Assert.Equal(ClaimStatus.Approved, store.Items[1001].Status);
    Assert.Equal(40_000m, store.Items[1001].ApprovedAmount);
}
```

**Benefits**

- Adding `ArchiveOlderThanAsync` to `IClaimArchiver` doesn't break any approval test.
- Fakes are cheap, so tests don't need a mocking library at all.
- A test that needs many interfaces is a hint the class under test has too many responsibilities (SRP).

## 7. Avoiding Too Many Tiny Interfaces

ISP can be overdone, producing "interface soup".

```csharp
// Too far: one interface per method, used by one class, implemented by one class
public interface IClaimGetter      { Task<Claim?> GetAsync(int id); }
public interface IClaimSearcher    { Task<IReadOnlyList<Claim>> SearchAsync(string? n, ClaimStatus? s); }
public interface IClaimAdder       { Task AddAsync(Claim c); }
public interface IClaimUpdater     { Task UpdateAsync(Claim c); }
// ClaimApprovalService(IClaimGetter g, IClaimUpdater u, IClaimAuditor a, IClaimNotifierGetter n...)
```

**Signs of over-segregation**

- Interfaces with one member that always travel together (every consumer of `IClaimGetter` also takes `IClaimSearcher`).
- Constructors with many single-method interfaces from the same class.
- DI registration that forwards the same object to six interfaces.
- Names that are verbs-with-`er` for every method.

**Guidelines**

- Split by **client need (role)**, not by method. If every client uses the same three members, they're one role.
- Start with a reasonable interface; split when a second, different client or an implementation that can't honour all members appears.
- Members that are always used together stay together (cohesion).
- For single-method roles, a delegate (`Func<int, Task<Claim?>>`) or a small interface are both fine; prefer the interface when it carries a domain name and is registered in DI.
- Default interface methods (C# 8+) can help evolve an interface without breaking implementers, but they don't fix a fat interface.

| Too fat | Balanced | Too thin |
| --- | --- | --- |
| `IClaimRepository` with 9+ unrelated members | `IClaimReader`, `IClaimWriter`, `IClaimStatistics` | `IClaimGetter`, `IClaimAdder`, `IClaimUpdater`... |
| Fake members, LSP violations | Each consumer sees its role | Constructor bloat, hard to navigate |

**Patterns connected to ISP:** Adapter (adapt a fat third-party API to a narrow role interface you own), Facade (one simple interface over a complex subsystem), Proxy/Decorator (easier to write when the interface is small), CQRS (queries and commands as separate interfaces).

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- ISP: no client should depend on members it doesn't use.
- Fat interfaces cause throwing/empty implementations (LSP violations), wide recompiles and heavy mocks.
- Design role interfaces around client needs, not header interfaces around a class.
- One class may implement several role interfaces; forward them to one instance in DI.
- `IReadRepository<T>` / `IWriteRepository<T>` is the generic ISP-friendly repository shape and fits CQRS.
- .NET collections are a model: accept `IEnumerable<T>` or `IReadOnlyList<T>` instead of `List<T>`.
- Narrow interfaces make fakes trivial and tests focused.
- Don't overdo it: split by role, keep members that are always used together in one interface.

**Cheat sheet**

```csharp
// Fat
public interface IClaimRepository { /* Get, Search, Add, Update, Delete, Export, Stats, Archive, Import */ }

// Role interfaces
public interface IClaimReader { Task<Claim?> GetAsync(int id, CancellationToken ct = default); }
public interface IClaimWriter { Task UpdateAsync(Claim c, CancellationToken ct = default); }
public interface IClaimStatistics { Task<decimal> GetTotalPaidAsync(string hospital, int year, CancellationToken ct = default); }

public sealed class EfClaimRepository : IClaimReader, IClaimWriter, IClaimStatistics { /* ... */ }

// One instance, many roles
builder.Services.AddScoped<EfClaimRepository>();
builder.Services.AddScoped<IClaimReader>(sp => sp.GetRequiredService<EfClaimRepository>());
builder.Services.AddScoped<IClaimWriter>(sp => sp.GetRequiredService<EfClaimRepository>());

// Generic read/write split
public interface IReadRepository<T>  { Task<T?> GetByIdAsync(int id, CancellationToken ct = default); }
public interface IWriteRepository<T> { void Add(T e); Task<int> SaveChangesAsync(CancellationToken ct = default); }

// Ask for the least you need
decimal Total(IEnumerable<Claim> claims) => claims.Sum(c => c.Amount);
```

**Checklist**

- [ ] State ISP from both the implementer's and the consumer's side
- [ ] Spot a fat interface by its `NotSupportedException` implementations
- [ ] Split `IClaimRepository` into role interfaces based on its consumers
- [ ] Register one class behind several interfaces sharing one scoped instance
- [ ] Write `IReadRepository<T>` and `IWriteRepository<T>` with open generic DI registration
- [ ] Explain the `IEnumerable` / `ICollection` / `IList` / `IReadOnlyList` ladder
- [ ] Choose parameter and return collection types correctly
- [ ] Write a hand-made fake for a role interface in a unit test
- [ ] Recognise interface soup and merge roles that always travel together

**Interview questions (short answers)**

1. **What is the Interface Segregation Principle?** Clients should not be forced to depend on interfaces or members they don't use; prefer several small, client-specific interfaces.
2. **What is a fat interface?** One with many members serving different clients, so implementers and consumers get members they don't need.
3. **What is a role interface?** An interface describing one client's needs (e.g. `IClaimReader`), as opposed to a header interface copying all of a class's methods.
4. **How do ISP and LSP relate?** Fat interfaces force classes to fake or throw on members they can't support, which breaks LSP; segregation removes that pressure.
5. **How do ISP and SRP differ?** SRP is about why a class changes; ISP is about what a client depends on. Both lead to smaller, cohesive units.
6. **Can one class implement several segregated interfaces?** Yes, and that's common; each consumer sees only its role.
7. **How do you register one class for several interfaces in ASP.NET Core?** Register the concrete type, then register each interface with a factory returning `sp.GetRequiredService<Concrete>()`.
8. **Give a .NET example of ISP.** The collection interfaces: `IEnumerable<T>`, `IReadOnlyCollection<T>`, `IReadOnlyList<T>`, `ICollection<T>`, `IList<T>`; also `IComparer<T>`, `IDisposable`.
9. **Why accept `IEnumerable<T>` instead of `List<T>`?** The method then works with any sequence and promises not to modify it.
10. **Why separate read and write repositories?** Queries get only read access, commands get write access; it fits CQRS, supports read replicas and caching, and narrows dependencies.
11. **How does ISP help unit testing?** Mocks and fakes need only a few members, and the constructor shows exactly what the class uses.
12. **Can you over-apply ISP?** Yes; one interface per method causes constructor bloat and scattered code. Split by client role, not by method.
13. **How do you fix a fat third-party interface you don't own?** Wrap it with an Adapter that implements your own narrow role interface.
14. **Do default interface methods solve ISP problems?** No; they help evolve interfaces without breaking implementers, but clients still depend on the whole wide interface.
