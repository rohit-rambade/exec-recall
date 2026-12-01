# Owned Types, Complex Types & Value Objects

How to map value objects (an `Address`, a `Money` amount, a list of phone numbers) with EF Core: owned types with `OwnsOne`/`OwnsMany`, table splitting vs separate tables, complex types with `ComplexProperty` (EF Core 8+), records and immutability, the column names EF generates, limitations, and a preview of mapping owned and complex types to JSON columns.

## 1. Value Objects in Domain-Driven Design

| | Entity | Value object |
| --- | --- | --- |
| Identity | Has an id (`PatientId = 101`) | No id; defined by its values |
| Equality | Same id = same thing | Same values = equal |
| Mutability | Changes over time | Immutable; replace, don't modify |
| Lifetime | Independent | Belongs to an owner |
| Examples | `Patient`, `Claim`, `Hospital` | `Address`, `Money`, `DateRange`, `PhoneNumber` |

**Why bother?** A `Money` type cannot be added to a different currency by accident, an `Address` validates its PIN code once, and `Policy.Period.Contains(date)` is clearer than repeating `StartDate <= d && d <= EndDate`. The database still wants plain columns, so EF Core needs a way to flatten the object into its owner's row (or a child table).

**EF Core options**

| Feature | Since | Stored as | Has hidden key | Collections |
| --- | --- | --- | --- | --- |
| Owned type `OwnsOne` | EF Core 2.0 | Columns in owner table (table splitting) or its own table | Yes | |
| Owned type `OwnsMany` | EF Core 2.2 | Separate table (or JSON) | Yes | Yes |
| Complex type `ComplexProperty` | EF Core 8 | Columns in owner table (or JSON in EF Core 10) | No | JSON only (EF Core 10) |
| Value converter | EF Core 2.1 | One column | No | Via JSON/strings |

## 2. The `Address` Value Object

```csharp
namespace ClaimsData.Entities;

public class Address
{
    public required string Street { get; init; }
    public required string City { get; init; }
    public required string PinCode { get; init; }      // 6 digits in India
}

public class Patient
{
    public int PatientId { get; set; }
    public required string Name { get; set; }
    public char Gender { get; set; }
    public DateOnly DOB { get; set; }
    public required string City { get; set; }
    public Address? HomeAddress { get; set; }           // owned, optional
    public List<PhoneNumber> Phones { get; set; } = []; // owned collection (section 6)
    public List<Policy> Policies { get; set; } = [];
}

public class Hospital
{
    public int HospitalId { get; set; }
    public required string Name { get; set; }
    public required Address Address { get; set; }       // owned, required
    public List<Claim> Claims { get; set; } = [];
}
```

`Address` has no key property. Without configuration EF would complain that it needs a key, so tell EF it is **owned**: either `[Owned]` on the class or `OwnsOne` in the Fluent API.

## 3. `OwnsOne` with Table Splitting (the default)

```csharp
modelBuilder.Entity<Patient>().OwnsOne(p => p.HomeAddress, a =>
{
    a.Property(x => x.Street).HasMaxLength(100).IsUnicode(false);
    a.Property(x => x.City).HasMaxLength(50).IsUnicode(false);
    a.Property(x => x.PinCode).HasMaxLength(6).IsUnicode(false).IsFixedLength();
});
```

The owned properties become extra columns on `Patients`, named `<Navigation>_<Property>`:

Generated SQL (SQL Server, simplified):

```sql
ALTER TABLE [Patients] ADD [HomeAddress_Street]  varchar(100) NULL;
ALTER TABLE [Patients] ADD [HomeAddress_City]    varchar(50)  NULL;
ALTER TABLE [Patients] ADD [HomeAddress_PinCode] char(6)      NULL;
```

The columns are `NULL` even though the properties are `required`, because `HomeAddress` itself is optional: a patient without an address stores NULL in all three.

**Mapping onto existing TechNotesDb columns**: `Hospitals` already has `City`. Point the owned property at it with `HasColumnName`:

```csharp
modelBuilder.Entity<Hospital>(b =>
{
    b.OwnsOne(h => h.Address, a =>
    {
        a.Property(x => x.Street).HasColumnName("Street").HasMaxLength(100).IsUnicode(false);
        a.Property(x => x.City).HasColumnName("City").HasMaxLength(50).IsUnicode(false);   // existing column
        a.Property(x => x.PinCode).HasColumnName("PinCode").HasMaxLength(6).IsUnicode(false).IsFixedLength();
    });
    b.Navigation(h => h.Address).IsRequired();     // required dependent (EF Core 5+): columns NOT NULL
});
```

**Querying**: owned types are loaded automatically with their owner (no `Include`) and can be used in LINQ like normal properties.

```csharp
var puneHospitals = await db.Hospitals
    .Where(h => h.Address.City == "Pune")
    .OrderBy(h => h.Name)
    .Select(h => h.Name)
    .ToListAsync();
// City Care, Sunrise
```

```sql
SELECT [h].[Name]
FROM [Hospitals] AS [h]
WHERE [h].[City] = 'Pune'
ORDER BY [h].[Name];
```

**Under the hood**: an owned type is still an *entity type*. EF gives it a shadow key equal to the owner's key (`PatientId`), tracks it separately and treats the owner→owned link as a one-to-one relationship. That is why one owned instance cannot be shared by two owners.

**Updating**: replace the whole value (value objects are immutable).

```csharp
var ravi = await db.Patients.SingleAsync(p => p.PatientId == 101);
ravi.HomeAddress = new Address { Street = "12 FC Road", City = "Pune", PinCode = "411004" };
await db.SaveChangesAsync();
```

```sql
UPDATE [Patients] SET [HomeAddress_City] = @p0, [HomeAddress_PinCode] = @p1, [HomeAddress_Street] = @p2
WHERE [PatientId] = @p3;
```

## 4. Optional vs Required Owned Types

| | Optional (default) | Required (`Navigation(...).IsRequired()`) |
| --- | --- | --- |
| C# | `Address? HomeAddress` | `Address Address` |
| Columns | All NULL-able | NOT NULL for required properties |
| Owner loaded with all owned columns NULL | `HomeAddress == null` | Not allowed |
| Trap | If **every** owned property is nullable and all are NULL, EF cannot tell "empty address" from "no address" and returns `null` | |

Give an optional owned type at least one required property (here `City`), so EF can tell an empty object from a missing one.

## 5. Owned Type in a Separate Table

Use a separate table when the owned data is wide, rarely needed or shared by a table-per-type hierarchy.

```csharp
modelBuilder.Entity<Patient>().OwnsOne(p => p.HomeAddress, a =>
{
    a.ToTable("PatientAddresses");
    a.WithOwner().HasForeignKey("PatientId");
    a.Property(x => x.Street).HasMaxLength(100).IsUnicode(false);
    a.Property(x => x.City).HasMaxLength(50).IsUnicode(false);
    a.Property(x => x.PinCode).HasMaxLength(6).IsUnicode(false);
});
```

```sql
CREATE TABLE [PatientAddresses] (
    [PatientId] int          NOT NULL,
    [Street]    varchar(100) NOT NULL,
    [City]      varchar(50)  NOT NULL,
    [PinCode]   varchar(6)   NOT NULL,
    CONSTRAINT [PK_PatientAddresses] PRIMARY KEY ([PatientId]),
    CONSTRAINT [FK_PatientAddresses_Patients_PatientId] FOREIGN KEY ([PatientId])
        REFERENCES [Patients] ([PatientId]) ON DELETE CASCADE
);

-- Every Patients query now joins
SELECT [p].[PatientId], [p].[Name], ..., [p0].[PatientId], [p0].[City], [p0].[PinCode], [p0].[Street]
FROM [Patients] AS [p]
LEFT JOIN [PatientAddresses] AS [p0] ON [p].[PatientId] = [p0].[PatientId];
```

| | Table splitting | Separate table |
| --- | --- | --- |
| Extra join | No | Yes, on every owner query |
| Column names | `HomeAddress_City` | `City` in its own table |
| Nullability | Columns nullable for optional owned | Row missing = `null` |
| Good for | Small value objects (Address, Money) | Large or rarely used data |

## 6. `OwnsMany`: Phone Numbers

```csharp
public class PhoneNumber
{
    public required string Type { get; init; }       // Mobile, Home, Work
    public required string Number { get; init; }
}

modelBuilder.Entity<Patient>().OwnsMany(p => p.Phones, ph =>
{
    ph.ToTable("PatientPhones");
    ph.WithOwner().HasForeignKey("PatientId");
    ph.Property<int>("Id");                         // shadow key for each phone row
    ph.HasKey("Id");
    ph.Property(x => x.Type).HasMaxLength(10).IsUnicode(false);
    ph.Property(x => x.Number).HasMaxLength(15).IsUnicode(false);
});
```

```sql
CREATE TABLE [PatientPhones] (
    [Id]        int         NOT NULL IDENTITY,
    [PatientId] int         NOT NULL,
    [Type]      varchar(10) NOT NULL,
    [Number]    varchar(15) NOT NULL,
    CONSTRAINT [PK_PatientPhones] PRIMARY KEY ([Id]),
    CONSTRAINT [FK_PatientPhones_Patients_PatientId] FOREIGN KEY ([PatientId])
        REFERENCES [Patients] ([PatientId]) ON DELETE CASCADE
);
CREATE INDEX [IX_PatientPhones_PatientId] ON [PatientPhones] ([PatientId]);
```

Without the explicit key, EF uses a composite key of the owner FK plus a generated `Id` (`PatientId, Id`). Owned collections are also loaded automatically with the owner, so every `Patients` query joins `PatientPhones`; for large lists that is a reason to model a normal entity instead.

```csharp
var sunita = await db.Patients.SingleAsync(p => p.PatientId == 102);
sunita.Phones.Add(new PhoneNumber { Type = "Mobile", Number = "+919800000102" });
await db.SaveChangesAsync();          // INSERT INTO [PatientPhones] ...
```

## 7. Complex Types (`ComplexProperty`, EF Core 8+)

A **complex type** is the closest EF gets to a true value object: no key, no identity tracking, compared by value. Columns are stored in the owner's table just like table-split owned types.

```csharp
public record Money(decimal Amount, string Currency)
{
    public static Money Inr(decimal amount) => new(amount, "INR");

    public static Money operator +(Money a, Money b) =>
        a.Currency == b.Currency
            ? new Money(a.Amount + b.Amount, a.Currency)
            : throw new InvalidOperationException("Currency mismatch");
}

public class Claim
{
    public int ClaimId { get; set; }
    ...
    public required Money ClaimedAmount { get; set; }   // replaces decimal Amount in this example
    public decimal? ApprovedAmount { get; set; }
}

modelBuilder.Entity<Claim>().ComplexProperty(c => c.ClaimedAmount, m =>
{
    m.Property(x => x.Amount).HasColumnName("Amount").HasPrecision(12, 2);   // existing TechNotesDb column
    m.Property(x => x.Currency).HasColumnName("Currency")
     .HasMaxLength(3).IsUnicode(false).IsFixedLength()
     .HasDefaultValue("INR");
});
```

Generated SQL (SQL Server, simplified): only the new column is added; `Amount` already exists.

```sql
ALTER TABLE [Claims] ADD [Currency] char(3) NOT NULL DEFAULT 'INR';
```

Without `HasColumnName` the columns would be `ClaimedAmount_Amount` and `ClaimedAmount_Currency`.

**Querying a complex property**

```csharp
var total = await db.Claims.SumAsync(c => c.ClaimedAmount.Amount);           // 605000.00
var bigOnes = await db.Claims
    .Where(c => c.ClaimedAmount.Amount >= 100000)
    .Select(c => new { c.ClaimId, c.ClaimedAmount })
    .ToListAsync();
```

```sql
SELECT [c].[ClaimId], [c].[Amount], [c].[Currency]
FROM [Claims] AS [c]
WHERE [c].[Amount] >= 100000.0;
```

```text
ClaimId  ClaimedAmount
1002     Money { Amount = 120000.00, Currency = INR }
1005     Money { Amount = 250000.00, Currency = INR }
```

**Owned types vs complex types**

| | Owned type (`OwnsOne`) | Complex type (`ComplexProperty`) |
| --- | --- | --- |
| Identity in the change tracker | Yes (hidden key) | No |
| Same instance on two owners | Not allowed | Allowed (value semantics) |
| Equality | Reference / key | Value (all properties) |
| Records and structs | Classes recommended | Records and structs work well |
| Separate table | Yes (`ToTable`) | No, always in the owner's table (or JSON) |
| Collections | `OwnsMany` | JSON-mapped collections in EF Core 10 only |
| Optional (`null`) | Yes | EF Core 8/9: must be non-null; optional complex types from EF Core 10 |
| Change detection | Tracked like an entity | Compared by value on `DetectChanges` |
| Recommended for new code | When you need a table or a collection | Single-value value objects (`Money`, `Address`) |

## 8. Records, Immutability and Equality

**Records give value equality for free**

```csharp
var a = new Money(1000m, "INR");
var b = new Money(1000m, "INR");
Console.WriteLine(a == b);                 // True: compares values
var c = a with { Amount = 1500m };         // non-destructive copy
```

**Immutable value objects with EF**: EF needs to create instances when reading. It can use a constructor whose parameter names match the property names (`Money(decimal Amount, string Currency)` works), or `init` setters. Private setters and parameterless private constructors also work.

**Replace, don't mutate**

```csharp
claim.ClaimedAmount = claim.ClaimedAmount with { Amount = 50000m };   // good: new value
// claim.ClaimedAmount.Amount = 50000m;    // not possible with a positional record (init-only)
```

For owned types, replacing the instance makes EF delete-and-insert the owned "entity" in tracking terms (for table splitting it ends up as an UPDATE of the columns). Owned types with value equality (records) have caused tracking surprises in the past, because EF expects reference identity for entities; complex types were designed for records, so prefer `ComplexProperty` for record-based value objects.

**Validation in the constructor** keeps invalid values out of the domain:

```csharp
public record PinCode
{
    public string Value { get; }
    public PinCode(string value) =>
        Value = value.Length == 6 && value.All(char.IsDigit)
            ? value : throw new ArgumentException("PIN code must be 6 digits");
}
```

A single-value wrapper like `PinCode` is usually mapped with a **value converter** (one column) rather than an owned or complex type: `HasConversion(p => p.Value, v => new PinCode(v))`. See the Value Converters & JSON Columns page.

## 9. Limitations to Remember

- Owned types cannot have a `DbSet<T>` and cannot be queried on their own; always go through the owner.
- Other entities cannot hold foreign keys or navigations pointing *to* an owned type (navigations *from* an owned type to normal entities are allowed).
- Owned instances cannot be shared between owners; complex type instances can.
- Owned entities are always loaded with the owner; you cannot turn that off per query (use projections to avoid it).
- Inheritance hierarchies of owned types are not supported.
- Complex types (EF Core 8/9) cannot be null, cannot be collections outside JSON, and cannot be keys or have navigations.
- Optional owned types whose properties are all nullable come back as `null` when every column is NULL.
- Changing an owned/complex type's shape is a migration like any other column change.

## 10. JSON Mapping of Owned and Complex Types (Preview)

Instead of extra columns or tables, EF can store the value object as a JSON document in a single column (owned types EF Core 7+, complex types EF Core 10). Useful for flexible, read-mostly data.

```csharp
modelBuilder.Entity<Patient>().OwnsMany(p => p.Phones, ph => ph.ToJson());          // EF Core 7+
modelBuilder.Entity<Patient>().OwnsOne(p => p.HomeAddress, a => a.ToJson());         // EF Core 7+
// EF Core 10: complex types can also be mapped to JSON
// modelBuilder.Entity<Patient>().ComplexProperty(p => p.HomeAddress, a => a.ToJson());
```

```sql
ALTER TABLE [Patients] ADD [Phones] nvarchar(max) NULL;
-- stored value: [{"Type":"Mobile","Number":"+919800000102"}]
```

**Queries translate to SQL Server JSON functions**

```csharp
var withMobile = await db.Patients
    .Where(p => p.Phones.Any(ph => ph.Type == "Mobile"))
    .Select(p => p.Name)
    .ToListAsync();
```

```sql
SELECT [p].[Name]
FROM [Patients] AS [p]
WHERE EXISTS (
    SELECT 1
    FROM OPENJSON([p].[Phones], '$') WITH ([Type] varchar(10) '$.Type', [Number] varchar(15) '$.Number') AS [p0]
    WHERE [p0].[Type] = 'Mobile');
```

On SQL Server 2025 and Azure SQL, EF Core 10 can use the native `json` data type instead of `nvarchar(max)` (depends on the configured compatibility level; check the docs for your version). JSON columns are covered in more depth on the Value Converters & JSON Columns page.

| | Columns / tables | JSON column |
| --- | --- | --- |
| Schema changes | Migration per new property | None for new JSON properties |
| Indexing | Normal indexes | Computed columns or JSON indexes |
| Query performance | Best | Good for reads, weaker for filters |
| Reporting tools | Easy | Need JSON functions |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Value objects have no identity, are immutable and compare by value.
- `OwnsOne` stores the value object in the owner's table by default (table splitting) with `<Navigation>_<Property>` columns.
- `ToTable` on an owned type moves it to its own table keyed by the owner's key.
- `OwnsMany` always needs a separate table (or JSON) with its own key.
- Owned types are entity types with hidden keys and are auto-loaded with the owner.
- Complex types (EF Core 8+) have no key, support records and structs, and can be shared; in EF Core 8/9 they must be non-null.
- Map value objects onto existing columns with `HasColumnName` (e.g. `Hospital.Address.City` → `City`).
- Replace value objects with new instances (`with` expressions); never mutate in place.
- Optional owned types with all-nullable properties come back `null` when all columns are NULL.
- JSON mapping (`ToJson`) stores owned types (EF Core 7+) and complex types (EF Core 10) in one column.

**Cheat sheet**

```csharp
[Owned] public class Address { ... }                                     // or OwnsOne below
b.OwnsOne(p => p.HomeAddress, a => a.Property(x => x.City).HasMaxLength(50));  // table splitting
b.Navigation(h => h.Address).IsRequired();                               // required owned
b.OwnsOne(p => p.HomeAddress, a => { a.ToTable("PatientAddresses"); a.WithOwner().HasForeignKey("PatientId"); });
b.OwnsMany(p => p.Phones, ph => { ph.ToTable("PatientPhones"); ph.WithOwner().HasForeignKey("PatientId"); });
b.ComplexProperty(c => c.ClaimedAmount, m =>                             // EF Core 8+
{
    m.Property(x => x.Amount).HasColumnName("Amount").HasPrecision(12, 2);
    m.Property(x => x.Currency).HasColumnName("Currency").HasMaxLength(3);
});
b.OwnsMany(p => p.Phones, ph => ph.ToJson());                            // JSON column, EF Core 7+
public record Money(decimal Amount, string Currency);                    // value equality
claim.ClaimedAmount = claim.ClaimedAmount with { Amount = 50000m };      // replace, don't mutate
```

**Checklist**

- [ ] Explain entity vs value object with TechNotesDb examples
- [ ] Map `Address` on `Patient` with `OwnsOne` and predict the column names
- [ ] Map `Hospital.Address.City` onto the existing `City` column
- [ ] Move an owned type to its own table and explain the extra join
- [ ] Map phone numbers with `OwnsMany`
- [ ] Map `Money` on `Claim` with `ComplexProperty`
- [ ] Compare owned types and complex types (identity, sharing, nulls, tables)
- [ ] Use records and `with` for immutable value objects
- [ ] Store a value object as JSON with `ToJson`

**Interview questions (short answers)**

1. **What is a value object?** An immutable object defined by its values, with no identity, such as `Address` or `Money`.
2. **What is an owned type?** An entity type with a hidden key that belongs to one owner and is loaded and saved with it.
3. **What column names does `OwnsOne(p => p.HomeAddress)` produce?** `HomeAddress_Street`, `HomeAddress_City`, etc., in the owner's table.
4. **What is table splitting?** Several entity types (owner and owned) mapped to the same table, sharing the primary key.
5. **Can an owned type have its own table?** Yes, `ToTable(...)` inside `OwnsOne`; `OwnsMany` always uses one (or JSON).
6. **Do you need `Include` for owned types?** No, they are loaded automatically with the owner.
7. **What are complex types?** EF Core 8+ value-object mapping with no key or identity, compared by value, stored in the owner's columns.
8. **Owned vs complex type?** Owned types have identity, can have their own table and collections; complex types have value semantics, can be shared and are column-only (JSON in EF Core 10).
9. **Why use records for value objects?** Built-in value equality, immutability with `init`, and `with` expressions for copies.
10. **Why might an optional owned type come back as `null`?** If all its columns are NULL and none of its properties is required, EF cannot distinguish an empty object from a missing one.
11. **Can you query owned types directly with a `DbSet`?** No; always through the owner.
12. **When would you map a value object to JSON?** When the structure is flexible or nested and mostly read with the owner, and you want to avoid extra columns or tables.
13. **When is a value converter better than an owned/complex type?** For single-value wrappers like `PinCode` or strongly typed ids that fit one column.
