# Value Converters & JSON Columns

How EF Core translates between your .NET property types and database column types: built-in and custom value converters, value comparers, strongly-typed IDs, encrypted columns, JSON columns for nested documents, and primitive collections such as `List<string>`.

## 1. What a Value Converter Does

A **value converter** sits between the property and the column. On write it converts the model value to the provider value; on read it converts back. The column type follows the **provider** type.

```mermaid
flowchart LR
    A["Claim.Status<br/>ClaimStatus.Pending"] -- "to provider (SaveChanges, parameters)" --> B["Claims.Status<br/>'Pending' varchar(10)"]
    B -- "from provider (query materialization)" --> A
```

| Term | Meaning |
| --- | --- |
| Model type (`TModel`) | The CLR type on the entity (`ClaimStatus`, `ClaimId`, `bool`) |
| Provider type (`TProvider`) | The type the database provider understands (`string`, `int`, `char`) |
| Converter | A pair of expressions: `TModel -> TProvider` and `TProvider -> TModel` |
| Comparer | How the change tracker decides a value has changed and how it snapshots it |

**Rules to know up front**

- Converters are expressions, so EF Core can also use them for **parameters and constants** in queries (`c.Status == ClaimStatus.Pending` becomes `'Pending'` in SQL).
- `null` is never passed to a converter (by default); EF Core handles nulls itself.
- The database only sees the provider value. Any SQL that needs to understand the model value (`LIKE`, ranges, ordering on an encrypted column) will not work as you expect.

## 2. Built-in Converters

EF Core ships converters for the common cases. You rarely instantiate them; `HasConversion<TProvider>()` picks the right one.

```csharp
// ClaimsData/Configurations/ClaimConfiguration.cs
b.Property(c => c.Status)
 .HasConversion<string>()          // EnumToStringConverter<ClaimStatus> under the hood
 .HasMaxLength(10)
 .IsUnicode(false);                // varchar(10), matches the SQL script
```

```sql
-- Generated SQL (SQL Server, simplified): db.Claims.Where(c => c.Status == ClaimStatus.Pending)
SELECT [c].[ClaimId], [c].[Amount], [c].[Status], ...
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending'
-- 1002, 1007
```

Without the conversion the enum is stored as `int` (`0` = Pending, `1` = Approved...). Strings are bigger but readable, survive reordering of enum members, and match the existing `CHECK` constraint.

**Common built-in converters**

| Converter | Model -> Provider | Typical use |
| --- | --- | --- |
| `EnumToStringConverter<TEnum>` | enum -> `string` | `ClaimStatus` as `'Pending'` |
| `EnumToNumberConverter<TEnum, TNumber>` | enum -> `int`/`byte` | Default for enums |
| `BoolToZeroOneConverter<TProvider>` | `bool` -> `0`/`1` | Legacy `int` flags |
| `BoolToStringConverter` | `bool` -> `"N"`/`"Y"` (you choose) | Legacy `'Y'/'N'` columns |
| `BoolToTwoValuesConverter<TProvider>` | `bool` -> any two values | `bool` to `'N'`/`'Y'` as `char` |
| `DateTimeToTicksConverter` | `DateTime` -> `long` | Ticks storage |
| `DateTimeOffsetToBinaryConverter` | `DateTimeOffset` -> `long` | Providers without offset support |
| `GuidToStringConverter` | `Guid` -> `string` | Text GUIDs |
| `NumberToStringConverter<T>` | number -> `string` | Rare legacy schemas |
| `TimeSpanToTicksConverter` | `TimeSpan` -> `long` | Durations |

**bool to char: an `IsCashless` flag stored as `'Y'`/`'N'`**

```csharp
public class Hospital
{
    // ... HospitalId, Name, City, Claims
    public bool IsCashless { get; set; }          // demo property for this page
}

b.Property(h => h.IsCashless)
 .HasConversion(new BoolToTwoValuesConverter<char>('N', 'Y'))   // false -> 'N', true -> 'Y'
 .HasColumnType("char(1)");
```

**Conventions for all properties of a type** (`ConfigureConventions`, EF Core 6+) avoid repeating the same configuration:

```csharp
protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
{
    configurationBuilder.Properties<ClaimStatus>().HaveConversion<string>().HaveMaxLength(10);
    configurationBuilder.Properties<decimal>().HavePrecision(12, 2);
}
```

## 3. Custom Converters: `HasConversion` with Lambdas and `ValueConverter<TModel,TProvider>`

**Inline lambdas** for a one-off mapping. Example: a `Gender` enum on top of the existing `Patients.Gender char(1)` column.

```csharp
public enum Gender { Male, Female }

b.Property(p => p.Gender)                     // if Patient.Gender were of type Gender
 .HasConversion(
     g => g == Gender.Male ? 'M' : 'F',       // to provider
     c => c == 'M' ? Gender.Male : Gender.Female)   // from provider
 .HasColumnType("char(1)");
```

**A reusable `ValueConverter<TModel, TProvider>` class** when the same mapping is used in several places:

```csharp
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

public sealed class GenderConverter() : ValueConverter<Gender, char>(
    g => g == Gender.Male ? 'M' : 'F',
    c => c == 'M' ? Gender.Male : Gender.Female);

b.Property(p => p.Gender).HasConversion<GenderConverter>();
// or for every Gender property:
configurationBuilder.Properties<Gender>().HaveConversion<GenderConverter>();
```

**Limits of custom converters**

- The conversion runs in .NET, not SQL. `p.Gender == Gender.Female` works (EF converts the constant to `'F'`), but calling a method on the converted value (`p.Gender.ToString().StartsWith("F")`) cannot be translated.
- Converters must be pure expressions: no I/O, no DbContext access.
- A converter cannot map one property to two columns; use a complex type or owned type for that.

## 4. Value Comparers for Mutable Types

The change tracker snapshots each property when an entity is loaded and compares later. For immutable values (`int`, `string`, enums, records) the default comparison is fine. For a **mutable** reference type converted to a single column (a `List<string>`, an array, a custom class), the default compares references, so in-place changes go unnoticed.

```csharp
public class Claim
{
    // ...
    public List<string> Notes { get; set; } = [];      // demo: stored as one delimited string
}

var notesComparer = new ValueComparer<List<string>>(
    (a, b) => a!.SequenceEqual(b!),                                     // equality
    l => l.Aggregate(0, (h, s) => HashCode.Combine(h, s.GetHashCode())),// hash code
    l => l.ToList());                                                   // snapshot (deep copy)

b.Property(c => c.Notes)
 .HasConversion(
     l => string.Join('|', l),
     s => s.Split('|', StringSplitOptions.RemoveEmptyEntries).ToList(),
     notesComparer);
```

```csharp
var claim = await db.Claims.FindAsync(1002);
claim!.Notes.Add("Awaiting discharge summary");    // in-place mutation
await db.SaveChangesAsync();
// Without the comparer: no UPDATE is sent (same List reference)
// With the comparer:    UPDATE [Claims] SET [Notes] = @p0 WHERE [ClaimId] = @p1
```

You do **not** need a comparer for primitive collections (section 9) or JSON columns (sections 7-8); EF Core supplies one.

## 5. Strongly-Typed IDs

Passing `int` everywhere lets you swap a `PolicyId` for a `ClaimId` by mistake. A strongly-typed ID makes that a compile error.

```csharp
public readonly record struct ClaimId(int Value);
public readonly record struct PolicyId(int Value);

public class Claim
{
    public ClaimId ClaimId { get; set; }          // variant of the shared model for this section
    public PolicyId PolicyId { get; set; }
    // ...
}

public sealed class ClaimIdConverter() : ValueConverter<ClaimId, int>(id => id.Value, v => new ClaimId(v));
public sealed class PolicyIdConverter() : ValueConverter<PolicyId, int>(id => id.Value, v => new PolicyId(v));

protected override void ConfigureConventions(ModelConfigurationBuilder cb)
{
    cb.Properties<ClaimId>().HaveConversion<ClaimIdConverter>();
    cb.Properties<PolicyId>().HaveConversion<PolicyIdConverter>();
}

// OnModelCreating
modelBuilder.Entity<Claim>().HasKey(c => c.ClaimId);
modelBuilder.Entity<Claim>().Property(c => c.ClaimId).ValueGeneratedNever();   // keys are not identity in TechNotesDb
```

```csharp
var id = new ClaimId(1004);
var claim = await db.Claims.SingleAsync(c => c.ClaimId == id);
// LoadClaim(new PolicyId(2));   // compile error if the method expects ClaimId
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT TOP(2) [c].[ClaimId], [c].[Amount], [c].[Status], ...
FROM [Claims] AS [c]
WHERE [c].[ClaimId] = @id          -- @id = 1004 (int): converter applied to the parameter
-- 1004 | 85000.00 | Rejected
```

**Points to watch**

- Database-generated (identity) keys with converted types work, but EF needs to create temporary values; `ValueGeneratedNever()` (as in TechNotesDb) is simplest.
- Compare the whole ID (`c.ClaimId == id`), not `c.ClaimId.Value == 1004`. Member access on a converted value is generally not translatable (some versions translate simple cases; do not rely on it).
- The foreign key property type must match the principal key type (`Claim.PolicyId` is `PolicyId` when `Policy.PolicyId` is `PolicyId`).

## 6. Encrypting a Column via a Converter

A converter can encrypt on write and decrypt on read, for example a patient's national ID number.

```csharp
public class Patient
{
    // ...
    public string? NationalId { get; set; }      // demo column: sensitive
}

public sealed class EncryptedStringConverter(IDataProtector protector)
    : ValueConverter<string, string>(
        plain => protector.Protect(plain),
        cipher => protector.Unprotect(cipher));

// in ClaimsDbContext (protector injected through the constructor)
modelBuilder.Entity<Patient>()
    .Property(p => p.NationalId)
    .HasConversion(new EncryptedStringConverter(_protector))
    .HasMaxLength(500);                          // ciphertext is much longer than the plaintext
```

The model is built once and cached, so the converter (and the protector it captures) is shared by every context instance: use a singleton protector with a fixed purpose string, never per-request state.

**What stops working**

| Query | Works? | Why |
| --- | --- | --- |
| Load and read `p.NationalId` | Yes | Decrypted in .NET after materialization |
| `Where(p => p.NationalId == "ABC123")` | Only with **deterministic** encryption | EF encrypts the constant; with randomized encryption (Data Protection, AES with random IV) the ciphertext differs every time, so nothing matches |
| `StartsWith`, `Contains`, `LIKE` | No | SQL sees ciphertext |
| `OrderBy`, `<`, `>` | No (meaningless) | Ordering of ciphertext |
| Index usefulness | Equality only (deterministic) | |

**Other cautions:** key rotation needs a re-encryption job; keys must be shared by every app instance; the ciphertext column must be wide enough. For real compliance work consider SQL Server **Always Encrypted** (the driver encrypts transparently, with deterministic equality support) instead of a hand-written converter.

## 7. JSON Columns

A JSON column stores a nested object (or collection) in a single `nvarchar(max)` column, while you still query it with LINQ. Good for data that always travels with its owner and has no independent identity: metadata, settings, address snapshots.

**The demo document: `ClaimMetadata`**

```csharp
public class ClaimMetadata
{
    public required string Channel { get; set; }          // "Portal", "Agent", "Hospital"
    public bool IsCashless { get; set; }
    public string? ReferredBy { get; set; }
    public List<ClaimDocumentInfo> Documents { get; set; } = [];
}

public class ClaimDocumentInfo
{
    public required string Type { get; set; }             // "Bill", "DischargeSummary"
    public DateOnly UploadedOn { get; set; }
}

public class Claim
{
    // ... shared model properties
    public ClaimMetadata? Metadata { get; set; }
}
```

**Option A: owned type mapped to JSON (EF Core 7+)**

```csharp
modelBuilder.Entity<Claim>().OwnsOne(c => c.Metadata, mb =>
{
    mb.ToJson();                                  // one nvarchar(max) column named Metadata
    mb.OwnsMany(m => m.Documents);                // nested collection inside the same JSON
});
```

**Option B: complex type mapped to JSON (EF Core 10)**

EF Core 10 adds JSON mapping for **complex types** (value semantics, no hidden key), and the EF team positions it as the preferred option over owned types for new code. Check the release notes for your exact version before relying on it.

```csharp
modelBuilder.Entity<Claim>().ComplexProperty(c => c.Metadata, mb => mb.ToJson());
```

| | Owned type + `ToJson()` | Complex type + `ToJson()` |
| --- | --- | --- |
| Available | EF Core 7+ | EF Core 10 |
| Semantics | Entity-like (shadow key, tracked as owned entity) | Value object (compared by value) |
| Assign same instance to two owners | Not allowed | Allowed (copied) |
| `ExecuteUpdate` on inner properties | Limited | Supported in EF Core 10 (per release notes) |

**What is stored**

```csharp
db.Claims.Add(new Claim
{
    ClaimId = 1008, PolicyId = 1, HospitalId = 1, ClaimDate = new(2026, 1, 15),
    Amount = 22000, Status = ClaimStatus.Pending,
    Metadata = new ClaimMetadata
    {
        Channel = "Portal", IsCashless = true,
        Documents = [ new() { Type = "Bill", UploadedOn = new(2026, 1, 15) } ]
    }
});
await db.SaveChangesAsync();
```

```json
{"Channel":"Portal","IsCashless":true,"ReferredBy":null,"Documents":[{"Type":"Bill","UploadedOn":"2026-01-15"}]}
```

## 8. Querying Inside JSON

LINQ over JSON properties is translated to SQL Server JSON functions: `JSON_VALUE` for scalars and `OPENJSON` for collections.

**Filter on a scalar inside the document**

```csharp
var portalClaims = await db.Claims
    .Where(c => c.Metadata!.Channel == "Portal" && c.Metadata.IsCashless)
    .Select(c => new { c.ClaimId, c.Amount })
    .ToListAsync();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [c].[Amount]
FROM [Claims] AS [c]
WHERE JSON_VALUE([c].[Metadata], '$.Channel') = N'Portal'
  AND CAST(JSON_VALUE([c].[Metadata], '$.IsCashless') AS bit) = CAST(1 AS bit)
-- 1008 | 22000.00   (only the claim added above has metadata)
```

**Filter on a collection inside the document**

```csharp
var withBill = await db.Claims
    .Where(c => c.Metadata!.Documents.Any(d => d.Type == "Bill"))
    .Select(c => c.ClaimId)
    .ToListAsync();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId]
FROM [Claims] AS [c]
WHERE EXISTS (
    SELECT 1
    FROM OPENJSON([c].[Metadata], '$.Documents') WITH (
        [Type] nvarchar(max) '$.Type',
        [UploadedOn] date '$.UploadedOn'
    ) AS [d]
    WHERE [d].[Type] = N'Bill')
-- 1008
```

**Updating:** change a property and call `SaveChanges`. EF Core can send a partial update (`JSON_MODIFY`) when a single scalar changes, otherwise it rewrites the whole document.

```sql
-- c.Metadata.ReferredBy = "Dr Rao"; SaveChanges()  (simplified)
UPDATE [Claims] SET [Metadata] = JSON_MODIFY([Metadata], 'strict $.ReferredBy', @p0)
WHERE [ClaimId] = @p1;
```

**Indexing:** SQL Server cannot index inside `nvarchar` JSON directly. Add a computed column over `JSON_VALUE(Metadata, '$.Channel')` and index that if you filter on it often (see the SQL section's "Indexes" page).

## 9. Primitive Collections (EF Core 8+)

Since EF Core 8, a property of type `List<string>`, `int[]`, `List<DateOnly>` etc. maps to a single column containing a JSON array, with no converter and no extra table.

```csharp
public class Claim
{
    // ...
    public List<string> Tags { get; set; } = [];     // stored as nvarchar(max): ["urgent","cashless"]
}
```

```csharp
var urgent = await db.Claims
    .Where(c => c.Tags.Contains("urgent"))
    .Select(c => c.ClaimId)
    .ToListAsync();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId]
FROM [Claims] AS [c]
WHERE N'urgent' IN (
    SELECT [t].[value]
    FROM OPENJSON([c].[Tags]) WITH ([value] nvarchar(max) '$') AS [t]
)
```

Other operators work too: `c.Tags.Count > 1`, `c.Tags[0] == "urgent"`, `c.Tags.Any(t => t.StartsWith("cash"))`.

**Primitive collections as parameters.** The same machinery lets EF Core send a C# list as a single parameter, so one cached plan serves any list length:

```csharp
int[] ids = [1001, 1003, 1009];
var claims = await db.Claims.Where(c => ids.Contains(c.ClaimId)).ToListAsync();
// 1001, 1003 (1009 does not exist)
```

```sql
-- EF Core 8/9 default (simplified)
WHERE [c].[ClaimId] IN (SELECT [i].[value] FROM OPENJSON(@ids) WITH ([value] int '$') AS [i])
-- EF Core 10 default (per release notes): expanded, padded parameters
WHERE [c].[ClaimId] IN (@ids1, @ids2, @ids3)
```

The translation mode can be changed (for example with `UseParameterizedCollectionMode` in EF Core 10, or `EF.Constant` / `EF.Parameter` per query). Verify the API name against your version.

## 10. SQL Server Native `json` Type (SQL Server 2025 / Azure SQL, EF Core 10)

SQL Server 2025 and Azure SQL Database add a native `json` data type (binary storage, validated on write, faster `JSON_VALUE`). EF Core 10 can use it for JSON columns and primitive collections.

```csharp
// Azure SQL: json type used by default for JSON columns (EF Core 10, per release notes)
options.UseAzureSql(connectionString);

// SQL Server 2025: opt in via compatibility level 170
options.UseSqlServer(connectionString, o => o.UseCompatibilityLevel(170));

// Or explicitly per property
modelBuilder.Entity<Claim>().Property(c => c.Tags).HasColumnType("json");
```

Treat the exact defaults as version-specific: switching an existing `nvarchar(max)` column to `json` generates an `ALTER COLUMN` migration, so review it and test it on a copy of production data. Older SQL Server versions do not have the type at all.

## 11. Limitations

| Feature | Limitation |
| --- | --- |
| Value converters | Cannot translate method calls on the converted value; null not passed to converter; one property to one column |
| Enum as string | Renaming an enum member breaks existing rows (needs a data migration) |
| Strongly-typed IDs | `.Value` access in queries is unreliable; FK and PK types must match |
| Encrypted columns | Only equality (and only with deterministic encryption); no `LIKE`, range, sort |
| JSON columns | No FK or constraints inside the document; not directly indexable (use computed columns); whole-document rewrite on many updates |
| Owned JSON | Cannot share an instance between owners; inheritance inside JSON limited |
| Primitive collections | Elements must be primitives (or converted to primitives); no FKs; large arrays are slow to query |
| Native `json` type | SQL Server 2025 / Azure SQL only; EF Core 10 |

**When to use a table instead of JSON:** the data is queried on its own, needs FKs or constraints, is updated element by element frequently, or grows without bound. Claim documents with their own lifecycle belong in a `ClaimDocuments` table; a small metadata snapshot fits JSON.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A value converter maps a model type to a provider type in both directions; the column type follows the provider type.
- `HasConversion<string>()` on `ClaimStatus` stores `'Pending'` and keeps `WHERE Status = 'Pending'` translatable.
- Use `ConfigureConventions` to apply a converter to every property of a type.
- Mutable types converted to one column need a `ValueComparer` or in-place changes are not detected.
- Strongly-typed IDs (`readonly record struct ClaimId(int Value)`) give compile-time safety for the cost of a converter.
- Encrypting via a converter kills `LIKE`, ranges and ordering; randomized encryption kills equality too.
- `OwnsOne(...).ToJson()` (EF Core 7+) or `ComplexProperty(...).ToJson()` (EF Core 10) maps a nested object to one JSON column.
- Queries into JSON become `JSON_VALUE` (scalars) and `OPENJSON` (collections).
- Primitive collections (`List<string> Tags`) are JSON arrays in one column, EF Core 8+.
- SQL Server 2025 / Azure SQL native `json` type is supported by EF Core 10; check defaults per version.

**Cheat sheet**

```csharp
// Enum as text
b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10).IsUnicode(false);

// bool as 'N'/'Y'
b.Property(h => h.IsCashless).HasConversion(new BoolToTwoValuesConverter<char>('N', 'Y'));

// Lambda converter
b.Property(p => p.Gender).HasConversion(g => g == Gender.Male ? 'M' : 'F', c => c == 'M' ? Gender.Male : Gender.Female);

// Reusable converter + convention
public sealed class ClaimIdConverter() : ValueConverter<ClaimId, int>(id => id.Value, v => new ClaimId(v));
cb.Properties<ClaimId>().HaveConversion<ClaimIdConverter>();

// Converter + comparer for a mutable type
b.Property(c => c.Notes).HasConversion(toProvider, fromProvider, new ValueComparer<List<string>>(
    (a, b) => a!.SequenceEqual(b!), l => l.Aggregate(0, (h, s) => HashCode.Combine(h, s.GetHashCode())), l => l.ToList()));

// JSON column
modelBuilder.Entity<Claim>().OwnsOne(c => c.Metadata, mb => { mb.ToJson(); mb.OwnsMany(m => m.Documents); });
modelBuilder.Entity<Claim>().ComplexProperty(c => c.Metadata, mb => mb.ToJson());   // EF Core 10

// Primitive collection (EF Core 8+): no configuration needed
public List<string> Tags { get; set; } = [];
db.Claims.Where(c => c.Tags.Contains("urgent"));
```

**Checklist**

- [ ] Store `ClaimStatus` as `varchar(10)` text and confirm the SQL uses `'Pending'`
- [ ] Write a lambda converter and a reusable `ValueConverter<TModel,TProvider>` class
- [ ] Register a converter for all properties of a type in `ConfigureConventions`
- [ ] Add a `ValueComparer` for a converted `List<string>` and prove an in-place change is saved
- [ ] Introduce a `ClaimId` record struct with a converter and query by it
- [ ] Explain which queries break on an encrypted column
- [ ] Map `ClaimMetadata` to a JSON column and query `Channel` and `Documents`
- [ ] Add a `List<string> Tags` primitive collection and filter with `Contains`
- [ ] Check whether your SQL Server version supports the native `json` type

**Interview questions (short answers)**

1. **What is a value converter?** A pair of expressions that convert a property value to and from the column value when EF Core writes and reads.
2. **How do you store an enum as a string?** `HasConversion<string>()` (uses `EnumToStringConverter`), usually with `HasMaxLength`.
3. **Why store enums as strings?** Readable data, safe if enum members are reordered, matches text `CHECK` constraints; costs a bit more space.
4. **What is `ConfigureConventions` used for?** Pre-convention configuration for all properties of a type, such as a converter or precision.
5. **What is a value comparer and when do you need one?** It defines equality, hashing and snapshotting for change tracking; needed for mutable types converted to a single column.
6. **What are strongly-typed IDs?** Wrapper types like `ClaimId` around a primitive key so different IDs cannot be mixed up; mapped with a converter.
7. **Can you query an encrypted column?** Only by equality, and only if the encryption is deterministic; no `LIKE`, ranges or ordering.
8. **What does `ToJson()` do?** Maps an owned or complex type (and its nested collections) to a single JSON column.
9. **How are queries into JSON columns translated on SQL Server?** `JSON_VALUE` for scalar paths, `OPENJSON` for collections.
10. **What is a primitive collection?** A collection of primitives such as `List<string>` stored as a JSON array in one column (EF Core 8+).
11. **How does EF Core 8+ translate `ids.Contains(c.ClaimId)`?** As an `OPENJSON(@ids)` parameter in EF Core 8/9; EF Core 10 defaults to expanded parameters (per release notes).
12. **Owned types vs complex types for JSON?** Owned types have entity-like identity and cannot be shared; complex types (JSON in EF Core 10) have value semantics.
13. **When should JSON data be a table instead?** When it is queried independently, needs FKs/constraints, is updated element by element, or grows unbounded.
14. **How do you index a value inside JSON on SQL Server?** Add a computed column over `JSON_VALUE` and index it.
15. **What is the native `json` type?** A SQL Server 2025 / Azure SQL data type for validated, binary-stored JSON; EF Core 10 can map JSON columns to it.
