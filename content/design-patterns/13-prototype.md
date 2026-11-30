# Prototype

Create new objects by copying an existing, fully configured object instead of building them from scratch: shallow vs deep copy, `MemberwiseClone`, copy constructors, `ICloneable`, records with `with` expressions, and a prototype registry.

## 1. Intent

**Prototype** is a creational pattern: *specify the kinds of objects to create using a prototypical instance, and create new objects by copying this prototype*. The client asks an existing object to clone itself, so it does not need to know the concrete class or repeat expensive set-up (loading defaults, reading configuration, calling a database).

**Analogy:** an office keeps a filled-in claim form with the hospital name, policy rules and standard declarations already written. For each new patient, a clerk photocopies the template and fills in only the patient's name and amount. Nobody writes the whole form by hand each time.

## 2. The Problem

A claims team creates many claims that start from the same defaults: same hospital, same policy, same required documents, same checks. Building them by hand is repetitive, and the set-up is often expensive.

```csharp
public class Claim
{
    public int ClaimId { get; set; }
    public string PolicyNo { get; set; } = "";
    public string PatientName { get; set; } = "";
    public string HospitalName { get; set; } = "";
    public decimal Amount { get; set; }
    public List<string> RequiredDocuments { get; set; } = [];
    public ClaimRules Rules { get; set; } = new();
}

public class ClaimRules
{
    public decimal MaxRoomRentPerDay { get; set; }
    public decimal CoPayPercent { get; set; }
}

// Every caller repeats the same set-up, often after a slow lookup
Claim BuildCashlessClaim(int id, string patient, decimal amount)
{
    var rules = rulesRepository.LoadForPolicy("POL-778");     // DB call each time
    return new Claim
    {
        ClaimId = id,
        PolicyNo = "POL-778",
        PatientName = patient,
        HospitalName = "City Care",
        Amount = amount,
        RequiredDocuments = ["Discharge summary", "Final bill", "ID proof"],
        Rules = new ClaimRules { MaxRoomRentPerDay = rules.MaxRoomRentPerDay, CoPayPercent = rules.CoPayPercent }
    };
}
```

**The pain**

- Defaults are duplicated across factories, tests and controllers; changing one means hunting for all copies.
- Each object pays the cost of the slow set-up (DB lookups, parsing configuration).
- Code that only has an object of a base type (`Report`, `Shape`) cannot create "another one like this" without a `switch` on the concrete type.

```csharp
// "Give me a copy of this report" without Prototype
Report Copy(Report r) => r switch
{
    SalesReport s  => new SalesReport { Title = s.Title, Region = s.Region },
    ClaimsReport c => new ClaimsReport { Title = c.Title, Status = c.Status },
    _ => throw new NotSupportedException()                       // every new type edits this
};
```

## 3. Structure

```mermaid
classDiagram
    class IPrototype~T~ {
        <<interface>>
        +Clone() T
    }
    class ClaimTemplate {
        +PolicyNo
        +HospitalName
        +RequiredDocuments
        +Clone() ClaimTemplate
    }
    class Client {
        +CreateClaim()
    }
    class PrototypeRegistry {
        +Register(key, prototype)
        +Create(key) T
    }
    IPrototype~T~ <|.. ClaimTemplate
    Client --> PrototypeRegistry
    PrototypeRegistry o--> IPrototype~T~
```

| Participant | Role | In our example |
| --- | --- | --- |
| Prototype | Declares the cloning operation | `IPrototype<T>` with `Clone()` |
| Concrete prototype | Implements cloning (shallow or deep) | `ClaimTemplate`, `ReportTemplate` |
| Client | Creates new objects by asking a prototype to clone itself | Claim intake service |
| Registry (optional) | Stores named prototypes and hands out copies | `PrototypeRegistry<ReportTemplate>` |

### Shallow vs deep copy

| | Shallow copy | Deep copy |
| --- | --- | --- |
| Value-type fields (`int`, `decimal`, structs) | Copied | Copied |
| `string` | Reference copied (safe: strings are immutable) | Same |
| Reference-type fields (`List<T>`, objects) | **Reference copied: both objects share it** | New copies created recursively |
| Cost | Very cheap | Proportional to the object graph |
| How in C# | `MemberwiseClone()`, record `with` | Copy constructors, manual `Clone()`, serialization |

```text
Shallow:  original.Docs ──┐
                          ├──► List ["Discharge summary", "Final bill"]
          copy.Docs ──────┘      (one list, two owners)

Deep:     original.Docs ────► List ["Discharge summary", "Final bill"]
          copy.Docs ────────► List ["Discharge summary", "Final bill"]   (separate)
```

## 4. Implementation

A claim template that supports both a shallow and a deep clone. `MemberwiseClone()` is a `protected` method on `object` that copies every field bit by bit; deep copying is done by hand on top of it.

```csharp
namespace Claims.Prototype;

public interface IPrototype<out T>
{
    T Clone();
}

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class ClaimRules
{
    public decimal MaxRoomRentPerDay { get; set; }
    public decimal CoPayPercent { get; set; }

    public ClaimRules Copy() => (ClaimRules)MemberwiseClone();   // only value fields: shallow is enough
}

public class ClaimTemplate : IPrototype<ClaimTemplate>
{
    public int ClaimId { get; set; }
    public string PolicyNo { get; set; } = "";
    public string PatientName { get; set; } = "";
    public string HospitalName { get; set; } = "";
    public decimal Amount { get; set; }
    public ClaimStatus Status { get; set; } = ClaimStatus.Pending;
    public List<string> RequiredDocuments { get; set; } = [];
    public ClaimRules Rules { get; set; } = new();

    // Shallow: lists and Rules are SHARED with the original
    public ClaimTemplate ShallowClone() => (ClaimTemplate)MemberwiseClone();

    // Deep: start shallow, then replace every mutable reference with a copy
    public ClaimTemplate Clone()
    {
        var copy = (ClaimTemplate)MemberwiseClone();
        copy.RequiredDocuments = [.. RequiredDocuments];   // new list (C# 12 collection expression)
        copy.Rules = Rules.Copy();
        return copy;
    }

    public override string ToString() =>
        $"#{ClaimId} {PatientName} @ {HospitalName} {Amount:N0} docs=[{string.Join(", ", RequiredDocuments)}] copay={Rules.CoPayPercent}%";
}
```

**Using it**

```csharp
using Claims.Prototype;

// Expensive set-up done once
var cashlessTemplate = new ClaimTemplate
{
    PolicyNo = "POL-778",
    HospitalName = "City Care",
    RequiredDocuments = ["Discharge summary", "Final bill"],
    Rules = new ClaimRules { MaxRoomRentPerDay = 5000, CoPayPercent = 10 }
};

// Deep clones: independent claims
var c1 = cashlessTemplate.Clone();
c1.ClaimId = 1001; c1.PatientName = "Ravi Kumar"; c1.Amount = 45_000;
c1.RequiredDocuments.Add("Pharmacy bills");

var c2 = cashlessTemplate.Clone();
c2.ClaimId = 1002; c2.PatientName = "Anita Sharma"; c2.Amount = 18_500;

Console.WriteLine(c1);
Console.WriteLine(c2);
Console.WriteLine($"Template docs: {cashlessTemplate.RequiredDocuments.Count}");

// Shallow clone bug demonstration
var bad = cashlessTemplate.ShallowClone();
bad.RequiredDocuments.Add("Police FIR");      // also changes the template!
bad.Rules.CoPayPercent = 20;                  // also changes the template!
Console.WriteLine($"Template docs after shallow edit: {cashlessTemplate.RequiredDocuments.Count}, copay={cashlessTemplate.Rules.CoPayPercent}%");
```

```text
#1001 Ravi Kumar @ City Care 45,000 docs=[Discharge summary, Final bill, Pharmacy bills] copay=10%
#1002 Anita Sharma @ City Care 18,500 docs=[Discharge summary, Final bill] copay=10%
Template docs: 2
Template docs after shallow edit: 3, copay=20%
```

The last line is the classic Prototype bug: a shallow copy shares the nested `List` and `ClaimRules`, so editing the copy silently edits the template.

### Copy constructors

A copy constructor is often clearer than `MemberwiseClone`: it is explicit, works with `readonly`/`init` members, and the compiler warns if you forget to assign a non-nullable property.

```csharp
public class PolicyConfiguration
{
    public string PolicyNo { get; init; } = "";
    public decimal SumInsured { get; init; }
    public List<string> CoveredHospitals { get; init; } = [];
    public Dictionary<string, decimal> SubLimits { get; init; } = [];

    public PolicyConfiguration() { }

    // Copy constructor: deep copy of the collections
    public PolicyConfiguration(PolicyConfiguration other)
    {
        PolicyNo = other.PolicyNo;
        SumInsured = other.SumInsured;
        CoveredHospitals = [.. other.CoveredHospitals];
        SubLimits = new Dictionary<string, decimal>(other.SubLimits);
    }
}

var gold = new PolicyConfiguration
{
    PolicyNo = "GOLD-2026",
    SumInsured = 500_000,
    CoveredHospitals = ["City Care", "Apollo North"],
    SubLimits = new() { ["Cataract"] = 40_000, ["Maternity"] = 75_000 }
};
var corporate = new PolicyConfiguration(gold) { PolicyNo = "CORP-ACME" };   // copy, then override
```

The downside: a copy constructor is not polymorphic. If you hold a `Report` reference you cannot call "the right" copy constructor. Combine it with a virtual `Clone()` that each subclass overrides to call its own copy constructor.

### Serialization-based deep copy

```csharp
using System.Text.Json;

public static class DeepCopy
{
    public static T Clone<T>(T source) =>
        JsonSerializer.Deserialize<T>(JsonSerializer.SerializeToUtf8Bytes(source))!;
}

var copy = DeepCopy.Clone(gold);
```

| Pro | Con |
| --- | --- |
| One generic method copies any graph | Slow: serialize + parse + allocate everything (often 10-100x a hand-written copy) |
| Never forgets a nested list | Only copies what the serializer sees: public properties, needs setters/constructors |
| | Loses private fields, events, delegates, `[JsonIgnore]` members; breaks on cycles unless `ReferenceHandler.Preserve` |
| | Polymorphic types need `[JsonDerivedType]` or you get the base type back |

Use it in tests or tools, not in a hot path. `BinaryFormatter` was the old way and is **removed** in .NET 9+ for security reasons; never use it.

## 5. Real-World Example

**Prototype registry for report templates.** An admin defines report templates once (title, columns, filters, branding). Users generate a report by picking a template by name; the registry returns a deep copy which the user then customises.

```csharp
namespace Reports;

public abstract class ReportTemplate : IPrototype<ReportTemplate>
{
    public string Title { get; set; } = "";             // not 'required': copy ctors would need [SetsRequiredMembers]
    public List<string> Columns { get; set; } = [];
    public Dictionary<string, string> Filters { get; set; } = [];

    protected ReportTemplate() { }

    protected ReportTemplate(ReportTemplate other)      // copy constructor for subclasses
    {
        Title = other.Title;
        Columns = [.. other.Columns];
        Filters = new(other.Filters);
    }

    public abstract ReportTemplate Clone();             // polymorphic clone
}

public sealed class ClaimsReportTemplate : ReportTemplate
{
    public ClaimStatus? Status { get; set; }

    public ClaimsReportTemplate() { }
    private ClaimsReportTemplate(ClaimsReportTemplate other) : base(other) => Status = other.Status;

    public override ReportTemplate Clone() => new ClaimsReportTemplate(this);
}

public sealed class SettlementReportTemplate : ReportTemplate
{
    public string Currency { get; set; } = "INR";

    public SettlementReportTemplate() { }
    private SettlementReportTemplate(SettlementReportTemplate other) : base(other) => Currency = other.Currency;

    public override ReportTemplate Clone() => new SettlementReportTemplate(this);
}

public sealed class PrototypeRegistry<T> where T : IPrototype<T>
{
    private readonly Dictionary<string, T> _prototypes = new(StringComparer.OrdinalIgnoreCase);

    public void Register(string key, T prototype) => _prototypes[key] = prototype;

    public T Create(string key) =>
        _prototypes.TryGetValue(key, out var p)
            ? p.Clone()                                   // never hand out the original
            : throw new KeyNotFoundException($"No template '{key}'");

    public IEnumerable<string> Keys => _prototypes.Keys;
}
```

**Wiring into ASP.NET Core DI**

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton(_ =>
{
    var registry = new PrototypeRegistry<ReportTemplate>();
    registry.Register("pending-claims", new ClaimsReportTemplate
    {
        Title = "Pending Claims",
        Columns = ["ClaimId", "PatientName", "HospitalName", "Amount"],
        Status = ClaimStatus.Pending
    });
    registry.Register("monthly-settlements", new SettlementReportTemplate
    {
        Title = "Monthly Settlements",
        Columns = ["ClaimId", "ApprovedAmount", "SettledOn"],
        Filters = { ["Month"] = "current" }
    });
    return registry;
});

var app = builder.Build();

app.MapGet("/reports/{key}", (string key, string? hospital, PrototypeRegistry<ReportTemplate> registry) =>
{
    var report = registry.Create(key);                // deep copy: safe to mutate per request
    if (hospital is not null) report.Filters["Hospital"] = hospital;
    return Results.Ok(report);
});

app.Run();
```

```text
GET /reports/pending-claims?hospital=City%20Care
{ "status": "Pending", "title": "Pending Claims",
  "columns": ["ClaimId","PatientName","HospitalName","Amount"],
  "filters": { "Hospital": "City Care" } }

GET /reports/pending-claims          -> filters: {}   (the singleton prototype was not modified)
```

The registry is a **singleton shared by all requests**. If `Create` returned a shallow copy, one request adding a `Hospital` filter would leak into every later request. A deep clone is mandatory here.

## 6. Variations

**Records and `with` expressions (C# 9+): the modern prototype**

A record's `with` expression calls a compiler-generated copy constructor and then applies the changes. It is concise and works polymorphically (the runtime type is preserved).

```csharp
public record PolicyConfig(string PolicyNo, decimal SumInsured, List<string> CoveredHospitals);

var gold = new PolicyConfig("GOLD-2026", 500_000, ["City Care", "Apollo North"]);
var corp = gold with { PolicyNo = "CORP-ACME" };

corp.CoveredHospitals.Add("Sunrise Clinic");
Console.WriteLine(gold.CoveredHospitals.Count);   // 3  <- SHALLOW: the list is shared!
```

`with` is a **shallow** copy. Fixes:

- Make nested data immutable: `ImmutableList<string>` / `IReadOnlyList<string>` built from an array. Then sharing is safe because nobody can mutate it.
- Or override the copy constructor in the record to deep-copy:

```csharp
public record PolicyConfig(string PolicyNo, decimal SumInsured, List<string> CoveredHospitals)
{
    protected PolicyConfig(PolicyConfig other)             // used by 'with'
    {
        PolicyNo = other.PolicyNo;
        SumInsured = other.SumInsured;
        CoveredHospitals = [.. other.CoveredHospitals];
    }
}
```

**Immutable objects: cloning becomes free.** If an object and everything it references is immutable, a "copy" is just the same reference, and "change one field" is a `with` expression. This is why immutable records largely replace hand-written Prototype in modern C#.

**`ICloneable` and why it is discouraged**

```csharp
public class Claim : ICloneable
{
    public object Clone() => MemberwiseClone();     // returns object, deep or shallow? Nobody knows
}
```

- It does not say whether the copy is **shallow or deep**, so callers cannot rely on it (Microsoft's own guidelines say not to implement it in public APIs).
- It returns `object`, so every caller must cast.
- Better: a strongly typed `IPrototype<T>`, a copy constructor, or a record. Name methods clearly: `DeepClone()`, `ShallowCopy()`.

**Struct copies.** Assigning a `struct` already copies it (value semantics), so structs behave like a built-in shallow prototype; a struct containing a `List<T>` still shares that list.

**Thread safety.** Cloning reads the prototype. If the prototype is never mutated after registration (treat it as read-only), many threads can clone it in parallel safely. Do not let callers get a reference to the stored original.

**Delegate-based alternative.** If you just need "fresh objects with defaults", a factory `Func<Claim>` registered in DI is often enough: `services.AddTransient(_ => new Claim { HospitalName = "City Care" })`. Prototype is better when the defaults are *data* (configured at run time, loaded from a DB, edited by users).

## 7. Where .NET Uses It

| API | What it shows |
| --- | --- |
| `object.MemberwiseClone()` | Built-in shallow copy used to implement `Clone()` |
| `Array.Clone()` | Shallow copy of an array (elements that are references are shared) |
| `string.Clone()` | Returns the same instance: immutable objects need no copy |
| `List<T>` copy constructor `new List<T>(other)`, `[.. other]` | Copy-constructor style; shallow for the elements |
| `Dictionary<TKey,TValue>(IDictionary)` | Copy constructor |
| Records and `with` | Compiler-generated copy constructor + `<Clone>$` method |
| `HttpRequestMessage` / `JsonSerializerOptions(JsonSerializerOptions)` | Copy constructor: clone a configured options object, then tweak |
| `XmlNode.CloneNode(deep)` / `XNode` copy constructors | Explicit shallow vs deep flag |
| `DataSet.Copy()` vs `DataSet.Clone()` | `Copy()` = structure + data, `Clone()` = structure only |
| `ImmutableList<T>` / `ImmutableArray<T>` | Modifications return a new instance sharing structure internally |
| EF Core `PropertyValues.Clone()` | Copy of current/original values for an entity |

## 8. When to Use and When Not To

**Use it when**

- Creating an object is expensive (DB/config lookup, heavy computation) and many objects start from the same state.
- You need "another one like this" but only have a base-type reference (polymorphic copy).
- Users or admins define templates at run time (report templates, workflow presets, document templates).
- You want to snapshot state for undo/redo or "what-if" calculations (also see Memento).

**Avoid it when**

- Objects are cheap to construct; a factory or constructor with defaults is clearer.
- The graph has cycles, external resources (DB connections, file handles, `HttpClient`), or identity that must not be duplicated.
- Objects are immutable: just share them.

**Pitfalls**

- **Nested mutable lists**: shallow copies share them. The most common Prototype bug. Copy every `List`, `Dictionary` and mutable child object.
- Forgetting to update `Clone()` when a new field is added. Unit-test that clone and original do not share mutable references.
- Copying IDs, timestamps and audit fields that should be reset (`ClaimId`, `CreatedAt`, row version). Reset them in `Clone()` or in the factory that uses it.
- Copying event handlers: `MemberwiseClone` copies delegate fields, so the clone fires the original's subscribers.
- Serialization-based deep copy in a hot path: slow and silently drops non-public state.
- Handing out the registry's original object instead of a clone.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Factory Method / Abstract Factory | Alternatives for creating objects; a factory can be implemented by cloning stored prototypes instead of subclassing creators |
| Builder | Builder assembles a complex object step by step; Prototype copies a ready one. Often combined: clone a prototype, then tweak with a builder |
| Memento | Snapshot of state for undo; a deep clone is one easy way to take the snapshot |
| Composite / Decorator | Deep-cloning a composite tree must clone children recursively |
| Singleton | A prototype registry is commonly a singleton (in DI) |
| Flyweight | Opposite intent: Flyweight shares one instance, Prototype makes independent copies |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Prototype = create objects by cloning a configured instance instead of calling constructors.
- Shallow copy copies field values; reference fields end up shared. Deep copy duplicates the whole mutable graph.
- `MemberwiseClone()` is protected and shallow; use it as a starting point, then deep-copy mutable members.
- Copy constructors are explicit and safe but not polymorphic; pair them with a virtual `Clone()`.
- Serialization deep copy is generic but slow and lossy; keep it out of hot paths. `BinaryFormatter` is removed.
- Avoid `ICloneable`: unclear depth, returns `object`.
- Records' `with` is shallow; use immutable collections or a custom copy constructor.
- A prototype registry must always return clones, never the stored original.

**Cheat sheet**

```csharp
public interface IPrototype<out T> { T Clone(); }

public class Template : IPrototype<Template>
{
    public string Name { get; set; } = "";
    public List<string> Items { get; set; } = [];

    public Template Clone()
    {
        var c = (Template)MemberwiseClone();   // shallow
        c.Items = [.. Items];                  // deep-copy mutable members
        return c;
    }
}

public sealed class Registry<T> where T : IPrototype<T>
{
    private readonly Dictionary<string, T> _map = [];
    public void Add(string key, T p) => _map[key] = p;
    public T Create(string key) => _map[key].Clone();
}

// Modern: record + with (shallow!)
public record Config(string Name, ImmutableList<string> Items);
var b = a with { Name = "B" };
```

**Checklist**

- [ ] Explain the intent of Prototype with an analogy
- [ ] Explain shallow vs deep copy and draw what is shared
- [ ] Implement `Clone()` using `MemberwiseClone()` plus manual deep copies
- [ ] Write a copy constructor and a polymorphic virtual `Clone()`
- [ ] Explain why `ICloneable` is discouraged
- [ ] Show that a record `with` expression is shallow and how to fix it
- [ ] Build a prototype registry and register it as a DI singleton
- [ ] List the costs of serialization-based deep copy
- [ ] Write a test proving clone and original do not share lists

**Interview questions (short answers)**

1. **What is the Prototype pattern?** Creating new objects by copying an existing configured instance instead of constructing from scratch.
2. **Why use it?** To avoid expensive set-up, avoid duplicated default code, and copy objects polymorphically without knowing their concrete type.
3. **Shallow vs deep copy?** Shallow copies field values so reference-type members are shared; deep copy recursively duplicates mutable referenced objects.
4. **What does `MemberwiseClone` do?** A protected `object` method that creates a shallow, field-by-field copy without calling a constructor.
5. **Why is `ICloneable` discouraged?** It does not specify shallow or deep and returns `object`, so callers can't rely on it.
6. **Is a record `with` expression a deep copy?** No, shallow. Nested mutable collections are shared.
7. **How do you deep-copy a record?** Use immutable nested types, or define a `protected` copy constructor that copies collections.
8. **Downsides of JSON/serialization deep copy?** Slow, needs public settable members, loses private state and delegates, problems with cycles and polymorphism.
9. **What is a prototype registry?** A keyed store of prototypes that returns clones on request, e.g. report templates by name.
10. **Why must a registry return clones?** The stored prototype is shared (often a singleton); handing it out lets callers corrupt it for everyone.
11. **Copy constructor vs `Clone()`?** Copy constructor is explicit and compile-checked but not virtual; `Clone()` can be virtual and polymorphic. Combine both.
12. **Does assigning a struct copy it?** Yes, value semantics give a shallow copy; reference fields inside are still shared.
13. **What fields should a clone usually reset?** Identity and audit fields: IDs, created timestamps, row versions, event subscriptions.
14. **Prototype vs Builder?** Builder builds step by step; Prototype copies an already-built object. They combine well.
15. **When is Prototype unnecessary?** When objects are cheap to build or immutable (just share them).
