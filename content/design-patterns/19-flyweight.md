# Flyweight

Share the parts of many objects that never change so millions of small objects cost a fraction of the memory: intrinsic vs extrinsic state, a flyweight factory with a dictionary cache, measuring memory before and after, and where .NET already does this for you.

## 1. Intent

**Flyweight** uses sharing to support large numbers of fine-grained objects efficiently. You split an object's data into **intrinsic state** (shared, immutable, identical across many objects) and **extrinsic state** (unique per use, passed in or stored by the caller). One shared flyweight instance holds the intrinsic state; thousands of contexts point at it.

**Analogy:** a printed book does not store a separate copy of the shape of the letter "e" for every "e" on every page. The font stores the glyph once (intrinsic); the page only stores *which* glyph goes *where* (extrinsic: position, size, colour).

| State | Where it lives | Example |
| --- | --- | --- |
| Intrinsic | Inside the shared flyweight, immutable | Diagnosis code `E11.9`, its description, category, base weight |
| Extrinsic | In the context object or passed to methods | Claim line id, amount, date of service |

## 2. The Problem

A claims system imports 2 million claim lines per night. Each line carries a full diagnosis object with an ICD code, a long description and a category. There are only around 70,000 distinct ICD-10 codes, and a typical batch uses a few thousand, but every line allocates its own copy.

```csharp
public class Diagnosis
{
    public string Code { get; set; } = "";
    public string Description { get; set; } = "";       // ~60-120 chars
    public string Category { get; set; } = "";
    public decimal RiskWeight { get; set; }
}

public class ClaimLine
{
    public long LineId { get; set; }
    public int ClaimId { get; set; }
    public decimal Amount { get; set; }
    public DateOnly ServiceDate { get; set; }
    public Diagnosis Diagnosis { get; set; } = new();   // a NEW object per line
}

// Importer: one Diagnosis allocation per line, even for the same code
foreach (var row in csvRows)
{
    lines.Add(new ClaimLine
    {
        LineId = row.LineId,
        ClaimId = row.ClaimId,
        Amount = row.Amount,
        ServiceDate = row.ServiceDate,
        Diagnosis = new Diagnosis
        {
            Code = row.Code,
            Description = row.Description,             // new string from the parser
            Category = row.Category,
            RiskWeight = row.RiskWeight
        }
    });
}
```

**The pain**

- 2 million `Diagnosis` objects plus 6 million strings, most of them duplicates: hundreds of MB of heap.
- Large heaps mean longer Gen 2 garbage collections and more paging on small containers.
- Mutable `Diagnosis` objects make sharing unsafe: one line could "fix" a description and corrupt others.

## 3. Structure

```mermaid
classDiagram
    class IFlyweight {
        <<interface>>
        +Operation(extrinsicState)
    }
    class ConcreteFlyweight {
        -intrinsicState
        +Operation(extrinsicState)
    }
    class FlyweightFactory {
        -cache : Dictionary~key, IFlyweight~
        +Get(key) IFlyweight
    }
    class Context {
        -extrinsicState
        -flyweight : IFlyweight
    }
    IFlyweight <|.. ConcreteFlyweight
    FlyweightFactory o--> IFlyweight : caches
    Context --> IFlyweight : shares
    Client --> FlyweightFactory
    Client --> Context
```

| Participant | Role | In our example |
| --- | --- | --- |
| Flyweight | Immutable object holding intrinsic state | `DiagnosisCode` record |
| Flyweight factory | Creates flyweights once and returns cached instances | `DiagnosisCodeFactory` |
| Context | Holds extrinsic state plus a reference to a flyweight | `ClaimLine` |
| Client | Asks the factory for flyweights, builds contexts | The nightly importer |

## 4. Implementation

The flyweight is an immutable record; the factory caches by code; claim lines keep a reference, not a copy.

```csharp
namespace Claims.Flyweight;

// Flyweight: intrinsic, immutable, shared
public sealed record DiagnosisCode(string Code, string Description, string Category, decimal RiskWeight)
{
    // Behaviour that takes extrinsic state as a parameter
    public decimal RiskScore(decimal lineAmount) => Math.Round(lineAmount * RiskWeight / 1000m, 2);
}

// Factory: the cache
public sealed class DiagnosisCodeFactory
{
    private readonly Dictionary<string, DiagnosisCode> _cache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Func<string, DiagnosisCode> _loader;

    public DiagnosisCodeFactory(Func<string, DiagnosisCode> loader) => _loader = loader;

    public int Count => _cache.Count;

    public DiagnosisCode Get(string code)
    {
        if (!_cache.TryGetValue(code, out var flyweight))
        {
            flyweight = _loader(code);           // created once per distinct code
            _cache[code] = flyweight;
        }
        return flyweight;
    }
}

// Context: extrinsic state + reference to the shared flyweight
public readonly record struct ClaimLine(long LineId, int ClaimId, decimal Amount, DateOnly ServiceDate, DiagnosisCode Diagnosis);
```

**Console demo with memory measurement**

```csharp
using Claims.Flyweight;

Dictionary<string, (string Desc, string Cat, decimal W)> icd = new()
{
    ["E11.9"] = ("Type 2 diabetes mellitus without complications", "Endocrine", 1.4m),
    ["I10"]   = ("Essential (primary) hypertension", "Circulatory", 1.2m),
    ["J18.9"] = ("Pneumonia, unspecified organism", "Respiratory", 2.1m),
    ["K35.80"]= ("Unspecified acute appendicitis", "Digestive", 2.6m),
};
string[] codes = [.. icd.Keys];

const int lineCount = 1_000_000;

// BEFORE: a fresh object + fresh strings per line
long before = GC.GetTotalMemory(forceFullCollection: true);
var naive = new List<ClaimLine>(lineCount);
for (int i = 0; i < lineCount; i++)
{
    var c = codes[i % codes.Length];
    var (d, cat, w) = icd[c];
    naive.Add(new ClaimLine(i, 1001 + i % 500, 4_500m, new DateOnly(2026, 3, 1),
        new DiagnosisCode(new string(c), new string(d), new string(cat), w)));   // simulate parser copies
}
long naiveBytes = GC.GetTotalMemory(true) - before;
naive = null!;
GC.Collect();

// AFTER: flyweights from the factory
var factory = new DiagnosisCodeFactory(code => { var (d, cat, w) = icd[code]; return new DiagnosisCode(code, d, cat, w); });
before = GC.GetTotalMemory(true);
var shared = new List<ClaimLine>(lineCount);
for (int i = 0; i < lineCount; i++)
{
    shared.Add(new ClaimLine(i, 1001 + i % 500, 4_500m, new DateOnly(2026, 3, 1), factory.Get(codes[i % codes.Length])));
}
long sharedBytes = GC.GetTotalMemory(true) - before;

Console.WriteLine($"Distinct flyweights : {factory.Count}");
Console.WriteLine($"Naive               : {naiveBytes / 1_048_576} MB");
Console.WriteLine($"Flyweight           : {sharedBytes / 1_048_576} MB");
Console.WriteLine($"Same instance?      : {ReferenceEquals(shared[0].Diagnosis, shared[4].Diagnosis)}");
Console.WriteLine($"Risk score line 0   : {shared[0].Diagnosis.RiskScore(shared[0].Amount)}");
```

```text
Distinct flyweights : 4
Naive               : 290 MB      (approximate; varies by runtime)
Flyweight           : 46 MB
Same instance?      : True
Risk score line 0   : 6.30
```

**Points**

- `GC.GetTotalMemory(true)` is a rough guide. For real numbers use BenchmarkDotNet's `[MemoryDiagnoser]`, `dotnet-counters` or a memory profiler (Visual Studio, dotMemory, PerfView).
- The `ClaimLine` here is a `record struct` stored inline in the list, so the remaining cost is mostly the line data itself.
- The flyweight must be **immutable**. A `sealed record` with positional properties (init-only) is a natural fit.

## 5. Real-World Example

**Hospital map with thousands of markers.** A network map shows 25,000 hospitals and clinics. Each marker has a type (Hospital, Clinic, Pharmacy, Lab) with a heavy icon (an SVG path or decoded bitmap, colour, size). Only the position, name and hospital id differ.

```csharp
namespace HospitalMap;

public enum FacilityType { Hospital, Clinic, Pharmacy, Lab }

// Flyweight: decoded icon data shared by every marker of the same type
public sealed class MarkerGlyph(FacilityType type, byte[] iconBytes, string colourHex)
{
    public FacilityType Type { get; } = type;
    public ReadOnlyMemory<byte> Icon { get; } = iconBytes;   // e.g. 40 KB decoded PNG
    public string ColourHex { get; } = colourHex;

    public string Render(double lat, double lng, string label) =>
        $"<marker type='{Type}' colour='{ColourHex}' at='{lat:F4},{lng:F4}'>{label}</marker>";
}

// Thread-safe factory registered as a singleton
public sealed class MarkerGlyphFactory(IWebHostEnvironment env)
{
    private readonly ConcurrentDictionary<FacilityType, MarkerGlyph> _cache = new();

    public MarkerGlyph Get(FacilityType type) =>
        _cache.GetOrAdd(type, t =>
        {
            var path = Path.Combine(env.WebRootPath, "icons", $"{t.ToString().ToLowerInvariant()}.png");
            var colour = t switch
            {
                FacilityType.Hospital => "#e11d48",
                FacilityType.Clinic   => "#2563eb",
                FacilityType.Pharmacy => "#16a34a",
                _                     => "#9333ea"
            };
            return new MarkerGlyph(t, File.ReadAllBytes(path), colour);
        });
}

// Context: extrinsic state only
public sealed record FacilityMarker(int HospitalId, string Name, double Lat, double Lng, MarkerGlyph Glyph)
{
    public string Render() => Glyph.Render(Lat, Lng, Name);
}
```

**Wiring into ASP.NET Core**

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSingleton<MarkerGlyphFactory>();
builder.Services.AddScoped<IFacilityRepository, FacilityRepository>();
var app = builder.Build();

app.MapGet("/map/markers", async (IFacilityRepository repo, MarkerGlyphFactory glyphs) =>
{
    var facilities = await repo.GetAllAsync();            // 25,000 rows
    return facilities
        .Select(f => new FacilityMarker(f.Id, f.Name, f.Lat, f.Lng, glyphs.Get(f.Type)).Render())
        .ToList();
});

app.Run();
```

Without the flyweight, 25,000 markers x 40 KB of icon bytes = about 1 GB. With it: 4 x 40 KB = 160 KB of icon data, plus the small marker records.

**Same idea for claims reference data:** load `Hospital`, `Policy` plan definitions or ICD codes once into a singleton lookup and let every `Claim` hold a reference (or just the key) instead of copying names and descriptions into each row.

## 6. Variations

**Thread-safe factory with `ConcurrentDictionary`**

```csharp
public sealed class DiagnosisCodeCache(Func<string, DiagnosisCode> loader)
{
    private readonly ConcurrentDictionary<string, DiagnosisCode> _cache = new(StringComparer.OrdinalIgnoreCase);
    public DiagnosisCode Get(string code) => _cache.GetOrAdd(code, loader);
}
```

`GetOrAdd` may call the loader twice under a race but always stores and returns one winner. If the loader is expensive, store `Lazy<T>` values: `GetOrAdd(code, c => new Lazy<DiagnosisCode>(() => loader(c))).Value`.

**Generic flyweight factory**

```csharp
public sealed class FlyweightFactory<TKey, TFlyweight>(Func<TKey, TFlyweight> create)
    where TKey : notnull
    where TFlyweight : class
{
    private readonly ConcurrentDictionary<TKey, TFlyweight> _cache = new();
    public TFlyweight Get(TKey key) => _cache.GetOrAdd(key, create);
    public int Count => _cache.Count;
}
```

**Pre-loaded (frozen) flyweights.** When the set is known up front, build it once and use `FrozenDictionary` (.NET 8+) for fast, read-only lookups:

```csharp
using System.Collections.Frozen;

FrozenDictionary<string, DiagnosisCode> codes = loadedFromDb.ToFrozenDictionary(c => c.Code, StringComparer.OrdinalIgnoreCase);
```

**Bounded caches.** If the key space is unbounded (free text, user ids), an unlimited dictionary is a memory leak. Use `IMemoryCache` with a size limit or eviction, or `HybridCache` (.NET 9+) for distributed scenarios.

**Enum-like static flyweights.** Static readonly instances are the simplest flyweight: `ClaimStatus.Approved`, `Currency.INR`, smart-enum classes.

**Value-type alternative.** Sometimes the best "flyweight" is storing a small key (`short CodeId`) in a struct and looking up the shared data in an array when needed. Struct arrays with no references also scan faster and give the GC less to trace.

## 7. Where .NET Uses It

| .NET feature | What is shared |
| --- | --- |
| `string.Intern(s)` / `string.IsInterned(s)` | One instance per distinct string value in the intern pool. String literals are interned automatically. |
| `ArrayPool<T>.Shared`, `MemoryPool<T>` | Buffers are rented and returned instead of allocated per call (pooling, a close cousin of flyweight). |
| `Encoding.UTF8`, `Encoding.ASCII` | Static cached encoder instances, never `new UTF8Encoding()` per call. |
| `StringComparer.Ordinal`, `EqualityComparer<T>.Default`, `Comparer<T>.Default` | Single shared stateless instances. |
| `Task.CompletedTask`, cached `Task<bool>` results | The runtime caches completed tasks for common results (`true`/`false`, small ints) to avoid allocations. |
| Boxed values and `Array.Empty<T>()` | `Array.Empty<T>()` returns one shared empty array per `T`; the runtime and libraries cache common boxed values. |
| `CultureInfo.GetCultureInfo("en-IN")` | Returns a cached, read-only culture instance. |
| `TimeZoneInfo.FindSystemTimeZoneById` | Cached zone objects. |
| `System.Drawing.Brushes.Red`, WPF `Brushes` | Shared frozen brush instances. |
| EF Core compiled model / `ValueComparer` instances | Model metadata is built once and shared by every `DbContext`. |

```csharp
string a = new string("PolicyGold".ToCharArray());
string b = new string("PolicyGold".ToCharArray());
Console.WriteLine(ReferenceEquals(a, b));                              // False
Console.WriteLine(ReferenceEquals(string.Intern(a), string.Intern(b))); // True

byte[] buffer = ArrayPool<byte>.Shared.Rent(64 * 1024);
try { /* read a claim document into buffer */ }
finally { ArrayPool<byte>.Shared.Return(buffer); }
```

**Caution with `string.Intern`:** the intern pool lives for the whole process and is never trimmed. Interning unbounded user input is a leak. For bounded parsing scenarios, a private `Dictionary<string,string>` or a `HashSet<string>` with `TryGetValue` gives you interning you control.

## 8. When to Use and When Not To

**Use when**

- You have a very large number of similar objects (100,000+) and memory or GC pressure is a measured problem.
- Most of each object's state can be made intrinsic and immutable.
- The extrinsic state is small or can be computed or passed in.
- Object identity does not matter to the application (equality by value is fine).

**Avoid when**

- Object counts are small: the factory and indirection add complexity for no gain.
- The "shared" data actually changes per object; you would end up with mutable shared state and bugs.
- You have not measured. Premature flyweights make code harder to read.
- Extrinsic state is large and must be passed everywhere; the bookkeeping cancels the savings.

**Pitfalls**

- **Mutable flyweights.** Any setter on a shared object is a bug waiting to happen. Use `record`, `init` or readonly fields.
- **Unbounded cache.** A factory keyed by arbitrary input never shrinks. Bound it or pre-load it.
- **Thread safety.** A plain `Dictionary` in a singleton factory breaks under concurrent requests. Use `ConcurrentDictionary` or `FrozenDictionary`.
- **Over-interning.** `string.Intern` on every parsed field pins memory forever.
- **Relying on reference equality.** Code that compares flyweights by reference breaks if someone creates one outside the factory. Make the constructor internal or private where possible.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Singleton | A flyweight factory is often a singleton; each flyweight is "one instance per key" rather than one instance total. |
| Factory Method / Abstract Factory | The flyweight factory is a factory that returns cached products instead of new ones. |
| Object Pool | Pooling reuses *mutable* objects one-at-a-time (rent and return); flyweight shares *immutable* objects simultaneously. |
| Composite | Leaf nodes of a large tree (characters in a document, tiles in a map) are often flyweights. |
| Proxy (caching proxy) | Both cache, but a caching proxy caches *results of calls*; flyweight shares *object instances*. |
| Prototype | Prototype copies objects to make new ones; flyweight avoids copies entirely. |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Flyweight is a **memory optimisation**: share immutable intrinsic state, keep extrinsic state outside.
- The factory is the gatekeeper: it returns an existing instance for a known key.
- Flyweights must be immutable and thread-safe to share.
- Measure before and after (BenchmarkDotNet `[MemoryDiagnoser]`, `dotnet-counters`, a memory profiler).
- In .NET you use flyweights daily: string interning, `Encoding.UTF8`, `Array.Empty<T>()`, `EqualityComparer<T>.Default`, cached tasks.
- Pooling (`ArrayPool<T>`) is a related technique for mutable buffers.
- Bound or pre-load the cache to avoid leaks.

**Cheat sheet**

```csharp
// Flyweight: immutable intrinsic state
public sealed record Glyph(string Code, string Description, decimal Weight)
{
    public decimal Score(decimal amount) => amount * Weight;   // extrinsic passed in
}

// Factory: cache by key
public sealed class GlyphFactory(Func<string, Glyph> create)
{
    private readonly ConcurrentDictionary<string, Glyph> _cache = new();
    public Glyph Get(string key) => _cache.GetOrAdd(key, create);
}

// Context: extrinsic state + shared reference
public readonly record struct Line(long Id, decimal Amount, Glyph Glyph);

// DI
builder.Services.AddSingleton(new GlyphFactory(code => LoadFromDb(code)));
```

**Checklist**

- [ ] Define intrinsic and extrinsic state with an example
- [ ] Make the flyweight type immutable (record or readonly)
- [ ] Write a factory with a dictionary cache
- [ ] Make the factory thread-safe with `ConcurrentDictionary`
- [ ] Measure memory before and after with `GC.GetTotalMemory` or BenchmarkDotNet
- [ ] Explain why an unbounded cache is a leak and how to bound it
- [ ] Name four .NET types or APIs that use flyweights
- [ ] Explain the difference between flyweight and object pool
- [ ] Use `string.Intern` and explain its risks

**Interview questions (short answers)**

1. **What is the Flyweight pattern?** A structural pattern that shares common immutable state across many objects to reduce memory.
2. **Intrinsic vs extrinsic state?** Intrinsic is shared and stored in the flyweight; extrinsic is unique per use and kept by the context or passed in.
3. **Why must flyweights be immutable?** Many contexts share one instance, so a change through one would affect all of them.
4. **What does the flyweight factory do?** Returns an existing instance for a key, creating and caching it only the first time.
5. **How do you make the factory thread-safe?** `ConcurrentDictionary.GetOrAdd`, optionally with `Lazy<T>` values, or a pre-built `FrozenDictionary`.
6. **Give .NET examples.** `string.Intern`, string literal interning, `Encoding.UTF8`, `Array.Empty<T>()`, `EqualityComparer<T>.Default`, `Task.CompletedTask`, `CultureInfo.GetCultureInfo`.
7. **Is `ArrayPool<T>` a flyweight?** It is pooling, a related idea: buffers are mutable and rented exclusively, not shared simultaneously.
8. **Flyweight vs Singleton?** Singleton has one instance per type; flyweight has one instance per distinct intrinsic value.
9. **Risk of `string.Intern`?** Interned strings live for the life of the process; interning unbounded input leaks memory.
10. **How do you prove the pattern helped?** Measure allocations and heap size before and after with BenchmarkDotNet's `[MemoryDiagnoser]` or a profiler.
11. **When not to use it?** Small object counts, mostly unique state, or when you have not measured a memory problem.
12. **How does a record help?** Records give immutability (init-only positional properties) and value equality, ideal for flyweights.
13. **Can a struct be a flyweight?** Usually the context is a small struct holding a reference or key to a shared class flyweight; structs themselves are copied, not shared.
14. **Flyweight vs caching proxy?** A caching proxy caches results of operations; flyweight shares object instances.
