# Inheritance Mapping

How EF Core stores a C# class hierarchy in SQL Server, using a `Payment` hierarchy for claim settlements: table-per-hierarchy (TPH) with a discriminator, table-per-type (TPT) and table-per-concrete-type (TPC), the tables and SQL each strategy produces for polymorphic and derived-type queries, the trade-offs, and why TPH is the sensible default.

## 1. The `Payment` Hierarchy

A settled claim is paid by bank transfer, cheque or UPI. All payments share an id, claim, amount and date; each method adds its own details.

```csharp
namespace ClaimsData.Entities;

public abstract class Payment                      // abstract: there is no "plain" payment
{
    public int PaymentId { get; set; }
    public int ClaimId { get; set; }
    public Claim Claim { get; set; } = null!;
    public decimal Amount { get; set; }
    public DateOnly PaidOn { get; set; }
}

public class BankTransferPayment : Payment
{
    public required string IfscCode { get; set; }
    public required string AccountLast4 { get; set; }
    public required string UtrNumber { get; set; }
}

public class ChequePayment : Payment
{
    public required string ChequeNo { get; set; }
    public required string BankName { get; set; }
    public DateOnly? ClearedOn { get; set; }
}

public class UpiPayment : Payment
{
    public required string UpiId { get; set; }
    public required string TransactionRef { get; set; }
}

// Claim gets a collection of the base type
public class Claim { ... public List<Payment> Payments { get; set; } = []; }

public class ClaimsDbContext : DbContext
{
    public DbSet<Payment> Payments => Set<Payment>();   // polymorphic set
    // Derived types are included because they inherit from a mapped type and are
    // configured below; DbSets for them are optional.
}
```

**Demo data** (one payment per settled claim; amounts equal the approved amounts)

```text
PaymentId  Type          ClaimId  Amount     PaidOn      Details
1          BankTransfer  1001     40000.00   2025-05-20  IFSC HDFC0001234, A/c ..4321, UTR UTR250520001
2          Cheque        1005     230000.00  2024-04-02  Cheque 000451, SBI, cleared 2024-04-05
3          Upi           1006     60000.00   2024-08-20  arjun@okaxis, ref UPI2408200001
```

Total paid: 330,000.00, matching the approved amounts of the three settled claims (40,000 + 230,000 + 60,000).

**Common configuration** (used with every strategy)

```csharp
modelBuilder.Entity<Payment>(b =>
{
    b.Property(p => p.PaymentId).ValueGeneratedNever();          // explicit ids, like TechNotesDb
    b.Property(p => p.Amount).HasPrecision(12, 2);
    b.HasOne(p => p.Claim).WithMany(c => c.Payments).HasForeignKey(p => p.ClaimId)
     .OnDelete(DeleteBehavior.Restrict);
});
modelBuilder.Entity<BankTransferPayment>(b =>
{
    b.Property(p => p.IfscCode).HasMaxLength(11).IsUnicode(false);
    b.Property(p => p.AccountLast4).HasMaxLength(4).IsUnicode(false);
    b.Property(p => p.UtrNumber).HasMaxLength(22).IsUnicode(false);
});
modelBuilder.Entity<ChequePayment>(b =>
{
    b.Property(p => p.ChequeNo).HasMaxLength(6).IsUnicode(false);
    b.Property(p => p.BankName).HasMaxLength(50).IsUnicode(false);
});
modelBuilder.Entity<UpiPayment>(b =>
{
    b.Property(p => p.UpiId).HasMaxLength(50).IsUnicode(false);
    b.Property(p => p.TransactionRef).HasMaxLength(30).IsUnicode(false);
});
```

**The two queries compared for each strategy**

```csharp
// Polymorphic: all payments, each materialised as its real derived type
var all = await db.Payments.OrderBy(p => p.PaymentId).ToListAsync();

// Derived type only
var upi = await db.Payments.OfType<UpiPayment>().ToListAsync();
// or: db.Set<UpiPayment>().ToListAsync()
```

```text
all -> [BankTransferPayment #1, ChequePayment #2, UpiPayment #3]
upi -> [UpiPayment #3 arjun@okaxis 60000.00]
```

## 2. TPH: Table per Hierarchy (Default)

All types share **one table**. A **discriminator** column says which CLR type each row is. Columns belonging to other derived types are NULL.

```csharp
modelBuilder.Entity<Payment>(b =>
{
    b.ToTable("Payments");
    b.HasDiscriminator<string>("PaymentType")         // shadow property, column PaymentType
     .HasValue<BankTransferPayment>("Bank")
     .HasValue<ChequePayment>("Cheque")
     .HasValue<UpiPayment>("Upi");
    b.Property("PaymentType").HasMaxLength(10).IsUnicode(false);
});
// No configuration at all also gives TPH, with a "Discriminator" column holding the class names.
```

Generated SQL (SQL Server, simplified):

```sql
CREATE TABLE [Payments] (
    [PaymentId]      int           NOT NULL,
    [ClaimId]        int           NOT NULL,
    [Amount]         decimal(12,2) NOT NULL,
    [PaidOn]         date          NOT NULL,
    [PaymentType]    varchar(10)   NOT NULL,
    [IfscCode]       varchar(11)   NULL,      -- BankTransfer only
    [AccountLast4]   varchar(4)    NULL,
    [UtrNumber]      varchar(22)   NULL,
    [ChequeNo]       varchar(6)    NULL,      -- Cheque only
    [BankName]       varchar(50)   NULL,
    [ClearedOn]      date          NULL,
    [UpiId]          varchar(50)   NULL,      -- UPI only
    [TransactionRef] varchar(30)   NULL,
    CONSTRAINT [PK_Payments] PRIMARY KEY ([PaymentId]),
    CONSTRAINT [FK_Payments_Claims_ClaimId] FOREIGN KEY ([ClaimId]) REFERENCES [Claims] ([ClaimId])
);
```

Derived-type columns are nullable even though the C# properties are `required`, because other row types leave them empty. Enforce per-type rules with check constraints if needed:

```csharp
b.ToTable("Payments", t => t.HasCheckConstraint("CK_Payments_Upi",
    "PaymentType <> 'Upi' OR (UpiId IS NOT NULL AND TransactionRef IS NOT NULL)"));
```

**Table contents**

```text
PaymentId ClaimId Amount    PaymentType IfscCode    AccountLast4 ChequeNo BankName UpiId        ...
1         1001    40000.00  Bank        HDFC0001234 4321         NULL     NULL     NULL
2         1005    230000.00 Cheque      NULL        NULL         000451   SBI      NULL
3         1006    60000.00  Upi         NULL        NULL         NULL     NULL     arjun@okaxis
```

**Polymorphic query**

```sql
SELECT [p].[PaymentId], [p].[Amount], [p].[ClaimId], [p].[PaidOn], [p].[PaymentType],
       [p].[AccountLast4], [p].[IfscCode], [p].[UtrNumber],
       [p].[BankName], [p].[ChequeNo], [p].[ClearedOn],
       [p].[TransactionRef], [p].[UpiId]
FROM [Payments] AS [p]
ORDER BY [p].[PaymentId];
```

EF reads `PaymentType` on each row to decide which class to create. (If the discriminator mapping is marked incomplete with `.IsComplete(false)`, EF adds `WHERE [p].[PaymentType] IN ('Bank', 'Cheque', 'Upi')` to ignore unknown values.)

**Derived-type query (`OfType<UpiPayment>`)**

```sql
SELECT [p].[PaymentId], [p].[Amount], [p].[ClaimId], [p].[PaidOn], [p].[PaymentType],
       [p].[TransactionRef], [p].[UpiId]
FROM [Payments] AS [p]
WHERE [p].[PaymentType] = 'Upi';
```

**TPH details**

- An index on the discriminator (often composite with a frequently filtered column) helps derived-type queries on large tables.
- Two derived types can **share a column** for a same-named property: `modelBuilder.Entity<ChequePayment>().Property(p => p.BankName).HasColumnName("BankName");` and the same on another type.
- Abstract base types get no discriminator value; only concrete types need one.
- An unknown discriminator value in the data causes an exception when materialising (unless the mapping is incomplete and filtered).

## 3. TPT: Table per Type

Each type gets its **own table**. The base table holds shared columns; each derived table holds only its own columns plus a PK that is also an FK to the base table.

```csharp
modelBuilder.Entity<Payment>().UseTptMappingStrategy();     // EF Core 7+ (EF Core 5/6: ToTable per type)
modelBuilder.Entity<Payment>().ToTable("Payments");
modelBuilder.Entity<BankTransferPayment>().ToTable("BankTransferPayments");
modelBuilder.Entity<ChequePayment>().ToTable("ChequePayments");
modelBuilder.Entity<UpiPayment>().ToTable("UpiPayments");
```

Generated SQL (SQL Server, simplified):

```sql
CREATE TABLE [Payments] (
    [PaymentId] int           NOT NULL,
    [ClaimId]   int           NOT NULL,
    [Amount]    decimal(12,2) NOT NULL,
    [PaidOn]    date          NOT NULL,
    CONSTRAINT [PK_Payments] PRIMARY KEY ([PaymentId]),
    CONSTRAINT [FK_Payments_Claims_ClaimId] FOREIGN KEY ([ClaimId]) REFERENCES [Claims] ([ClaimId])
);

CREATE TABLE [UpiPayments] (
    [PaymentId]      int         NOT NULL,
    [UpiId]          varchar(50) NOT NULL,     -- NOT NULL now: only UPI rows live here
    [TransactionRef] varchar(30) NOT NULL,
    CONSTRAINT [PK_UpiPayments] PRIMARY KEY ([PaymentId]),
    CONSTRAINT [FK_UpiPayments_Payments_PaymentId] FOREIGN KEY ([PaymentId]) REFERENCES [Payments] ([PaymentId])
);
-- BankTransferPayments and ChequePayments follow the same pattern
```

Inserting one `UpiPayment` writes **two rows**: one in `Payments`, one in `UpiPayments`.

**Polymorphic query**: LEFT JOIN every derived table and compute the type.

```sql
SELECT [p].[PaymentId], [p].[Amount], [p].[ClaimId], [p].[PaidOn],
       [b].[AccountLast4], [b].[IfscCode], [b].[UtrNumber],
       [c].[BankName], [c].[ChequeNo], [c].[ClearedOn],
       [u].[TransactionRef], [u].[UpiId],
       CASE
           WHEN [u].[PaymentId] IS NOT NULL THEN N'UpiPayment'
           WHEN [c].[PaymentId] IS NOT NULL THEN N'ChequePayment'
           WHEN [b].[PaymentId] IS NOT NULL THEN N'BankTransferPayment'
       END AS [Discriminator]
FROM [Payments] AS [p]
LEFT JOIN [BankTransferPayments] AS [b] ON [p].[PaymentId] = [b].[PaymentId]
LEFT JOIN [ChequePayments] AS [c] ON [p].[PaymentId] = [c].[PaymentId]
LEFT JOIN [UpiPayments] AS [u] ON [p].[PaymentId] = [u].[PaymentId]
ORDER BY [p].[PaymentId];
```

**Derived-type query (`OfType<UpiPayment>`)**

```sql
SELECT [p].[PaymentId], [p].[Amount], [p].[ClaimId], [p].[PaidOn], [u].[TransactionRef], [u].[UpiId]
FROM [Payments] AS [p]
INNER JOIN [UpiPayments] AS [u] ON [p].[PaymentId] = [u].[PaymentId];
```

TPT looks the most "normalised" and is easy for DBAs to read, but every polymorphic query joins all derived tables. With many derived types and deep hierarchies it is the slowest strategy.

## 4. TPC: Table per Concrete Type

Each **concrete** type gets a table containing **all** its columns, including inherited ones. The abstract base has no table. (EF Core 7+.)

```csharp
modelBuilder.Entity<Payment>().UseTpcMappingStrategy();
modelBuilder.Entity<BankTransferPayment>().ToTable("BankTransferPayments");
modelBuilder.Entity<ChequePayment>().ToTable("ChequePayments");
modelBuilder.Entity<UpiPayment>().ToTable("UpiPayments");
```

Generated SQL (SQL Server, simplified):

```sql
CREATE TABLE [UpiPayments] (
    [PaymentId]      int           NOT NULL,
    [ClaimId]        int           NOT NULL,
    [Amount]         decimal(12,2) NOT NULL,
    [PaidOn]         date          NOT NULL,
    [UpiId]          varchar(50)   NOT NULL,
    [TransactionRef] varchar(30)   NOT NULL,
    CONSTRAINT [PK_UpiPayments] PRIMARY KEY ([PaymentId]),
    CONSTRAINT [FK_UpiPayments_Claims_ClaimId] FOREIGN KEY ([ClaimId]) REFERENCES [Claims] ([ClaimId])
);
-- BankTransferPayments and ChequePayments: same shared columns + their own
```

**Keys must be unique across all tables.** `PaymentId = 3` must not exist in both `UpiPayments` and `ChequePayments`, otherwise EF would have two entities with the same key. Identity columns are per table, so they cannot guarantee this. Options:

```csharp
// 1. Explicit ids (this page): ValueGeneratedNever() and you assign them.

// 2. A shared sequence (what EF Core uses by default for TPC integer keys on SQL Server)
modelBuilder.HasSequence<int>("PaymentIds");
modelBuilder.Entity<Payment>().Property(p => p.PaymentId)
    .HasDefaultValueSql("NEXT VALUE FOR [PaymentIds]");

// 3. GUID keys
```

```sql
CREATE SEQUENCE [PaymentIds] START WITH 1 INCREMENT BY 1 NO CYCLE;
-- each table: [PaymentId] int NOT NULL DEFAULT (NEXT VALUE FOR [PaymentIds])
```

**Polymorphic query**: `UNION ALL` of every concrete table, with NULL placeholders and a literal discriminator.

```sql
SELECT [u].[PaymentId], [u].[Amount], [u].[ClaimId], [u].[PaidOn],
       [u].[AccountLast4], [u].[IfscCode], [u].[UtrNumber],
       [u].[BankName], [u].[ChequeNo], [u].[ClearedOn],
       [u].[TransactionRef], [u].[UpiId], [u].[Discriminator]
FROM (
    SELECT [b].[PaymentId], [b].[Amount], [b].[ClaimId], [b].[PaidOn],
           [b].[AccountLast4], [b].[IfscCode], [b].[UtrNumber],
           NULL AS [BankName], NULL AS [ChequeNo], NULL AS [ClearedOn],
           NULL AS [TransactionRef], NULL AS [UpiId], N'BankTransferPayment' AS [Discriminator]
    FROM [BankTransferPayments] AS [b]
    UNION ALL
    SELECT [c].[PaymentId], [c].[Amount], [c].[ClaimId], [c].[PaidOn],
           NULL, NULL, NULL,
           [c].[BankName], [c].[ChequeNo], [c].[ClearedOn],
           NULL, NULL, N'ChequePayment'
    FROM [ChequePayments] AS [c]
    UNION ALL
    SELECT [u0].[PaymentId], [u0].[Amount], [u0].[ClaimId], [u0].[PaidOn],
           NULL, NULL, NULL, NULL, NULL, NULL,
           [u0].[TransactionRef], [u0].[UpiId], N'UpiPayment'
    FROM [UpiPayments] AS [u0]
) AS [u]
ORDER BY [u].[PaymentId];
```

**Derived-type query (`OfType<UpiPayment>`)**: one table, no joins, no filter.

```sql
SELECT [u].[PaymentId], [u].[Amount], [u].[ClaimId], [u].[PaidOn], [u].[TransactionRef], [u].[UpiId]
FROM [UpiPayments] AS [u];
```

**TPC limitations**

- No table for the base type, so **another entity cannot have a database FK to `Payment`** (e.g. a `Refund.PaymentId`); EF still supports the navigation, but the constraint cannot be enforced in SQL.
- Loading a single payment by id without knowing its type (`Find<Payment>(3)`) has to look in every table.
- Shared columns are duplicated across tables; adding a base property is a migration on every table.

## 5. Polymorphic Querying Patterns

```csharp
// Filter on base properties: works across all types
var large = await db.Payments.Where(p => p.Amount > 50000).OrderBy(p => p.PaymentId).ToListAsync();
// [ChequePayment #2 230000.00, UpiPayment #3 60000.00]

// Type test in a filter
var nonUpi = await db.Payments.Where(p => !(p is UpiPayment)).CountAsync();   // 2

// Derived properties in a projection
var report = await db.Payments
    .OrderBy(p => p.PaymentId)
    .Select(p => new
    {
        p.PaymentId,
        p.Amount,
        Method = p is BankTransferPayment ? "Bank" : p is ChequePayment ? "Cheque" : "UPI",
        Reference = p is UpiPayment ? ((UpiPayment)p).TransactionRef
                  : p is ChequePayment ? ((ChequePayment)p).ChequeNo
                  : ((BankTransferPayment)p).UtrNumber
    })
    .ToListAsync();
```

```text
PaymentId  Amount     Method  Reference
1          40000.00   Bank    UTR250520001
2          230000.00  Cheque  000451
3          60000.00   UPI     UPI2408200001
```

```csharp
// Include on the base collection loads every derived type
var claim = await db.Claims.Include(c => c.Payments).SingleAsync(c => c.ClaimId == 1005);
// claim.Payments: [ChequePayment #2]

// Filter derived properties: cast inside the lambda or OfType first
var sbi = await db.Payments.OfType<ChequePayment>().Where(c => c.BankName == "SBI").ToListAsync();
```

Casts like `((UpiPayment)p).TransactionRef` are translated to SQL; on rows of other types they simply give NULL (no `InvalidCastException` in the database).

## 6. Performance and Schema Trade-offs

| | TPH | TPT | TPC |
| --- | --- | --- | --- |
| Tables | 1 | 1 base + 1 per type | 1 per concrete type |
| Polymorphic query | Single table scan/seek | LEFT JOIN all derived tables | UNION ALL of all tables |
| Derived-type query | `WHERE` on discriminator | INNER JOIN base + derived | One table, no filter |
| Insert | 1 row | 1 row per level (2+ rows) | 1 row |
| Derived columns NOT NULL | No (nullable) | Yes | Yes |
| Discriminator column | Yes | No (computed in SQL) | No (literal in SQL) |
| Key generation | Anything | Anything | Must be unique across tables (sequence/explicit/GUID) |
| FK to base type from other tables | Yes | Yes | Not enforceable |
| Wide / sparse rows | Yes, many NULLs | No | No |
| Schema readability for DBAs | Medium | High (normalised) | High per table |
| Overall speed (EF docs guidance) | Fastest in most cases | Slowest | Good, best for leaf-type queries |
| Available since | EF Core 1 | EF Core 5 | EF Core 7 |

## 7. Choosing a Strategy and Abstract Base Classes

**Recommended default: TPH.** One table, no joins, simple inserts, works with every key strategy and every FK. Most hierarchies have few derived types with a handful of extra columns, so the NULL cost is small.

- Choose **TPC** when you almost always query concrete types (`OfType<UpiPayment>`), derived types have many columns, and nothing needs a database FK to the base type.
- Choose **TPT** only when the schema must be normalised for other consumers (reporting, DBA rules) and you accept the joins.
- Consider **no inheritance at all**: a single `Payment` entity with a `Method` enum and an owned/JSON `Details` object is often simpler than a class hierarchy.

**Abstract base classes**

- An `abstract` base cannot be instantiated, so EF never materialises a plain `Payment`; every row must map to a concrete type.
- TPH: abstract types need no discriminator value. TPC: abstract types get no table. TPT: the abstract base still has a table (the shared columns).
- A non-abstract base is allowed (TPH gives it its own discriminator value; TPC gives it its own table).
- `DbSet<Payment>` works for an abstract base; you cannot `Add(new Payment())`, only derived instances.
- Mapping only part of a hierarchy: a base class that is not in the model (not configured, no `DbSet`) is just a C# base; its properties are mapped into each entity type with no inheritance in the database. This is the usual approach for shared audit fields (`BaseEntity` with `CreatedAt`).

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- TPH is the default: one table plus a discriminator; derived columns are nullable.
- `HasDiscriminator<string>("PaymentType").HasValue<T>("...")` controls the discriminator column and values.
- TPT (`UseTptMappingStrategy`, EF Core 7+) uses a table per type and joins for polymorphic queries.
- TPC (`UseTpcMappingStrategy`, EF Core 7+) uses a table per concrete type and `UNION ALL` for polymorphic queries.
- TPC keys must be unique across tables: use a sequence (EF's default for integer keys), explicit ids or GUIDs, not identity.
- `OfType<T>()` filters on the discriminator (TPH), inner-joins (TPT) or reads one table (TPC).
- TPC cannot enforce database FKs pointing at the base type.
- Abstract bases are never instantiated; EF needs a concrete type for every row.
- A C# base class that is not mapped as an entity is just shared properties, not inheritance in the database.

**Cheat sheet**

```csharp
// TPH (default)
b.HasDiscriminator<string>("PaymentType")
 .HasValue<BankTransferPayment>("Bank").HasValue<ChequePayment>("Cheque").HasValue<UpiPayment>("Upi");
b.Property("PaymentType").HasMaxLength(10);
// TPT (EF Core 7+)
modelBuilder.Entity<Payment>().UseTptMappingStrategy();
modelBuilder.Entity<UpiPayment>().ToTable("UpiPayments");
// TPC (EF Core 7+)
modelBuilder.Entity<Payment>().UseTpcMappingStrategy();
modelBuilder.HasSequence<int>("PaymentIds");
modelBuilder.Entity<Payment>().Property(p => p.PaymentId).HasDefaultValueSql("NEXT VALUE FOR [PaymentIds]");
// Queries
db.Payments.ToListAsync();                               // polymorphic
db.Payments.OfType<UpiPayment>().ToListAsync();          // derived only
db.Payments.Where(p => p is ChequePayment);              // type test
((UpiPayment)p).UpiId                                    // derived property in a projection
```

**Checklist**

- [ ] Define an abstract `Payment` base with three derived types
- [ ] Map it with TPH and a custom `PaymentType` discriminator
- [ ] Explain why derived columns are nullable in TPH
- [ ] Switch to TPT and describe the tables and the LEFT JOIN query
- [ ] Switch to TPC and explain why identity keys don't work
- [ ] Write a polymorphic query and an `OfType<T>` query and predict the SQL for each strategy
- [ ] Compare the three strategies in a table
- [ ] Justify TPH as the default and name cases for TPC
- [ ] Explain how abstract and unmapped base classes behave

**Interview questions (short answers)**

1. **What inheritance strategies does EF Core support?** TPH (default), TPT (EF Core 5+) and TPC (EF Core 7+).
2. **What is a discriminator?** A column in TPH that stores which CLR type a row represents.
3. **How do you customise the discriminator?** `HasDiscriminator<string>("PaymentType").HasValue<UpiPayment>("Upi")`.
4. **Why are derived columns nullable in TPH?** Rows of other types share the table and leave those columns empty.
5. **How does TPT query a polymorphic set?** It LEFT JOINs the base table to every derived table and computes the type with a `CASE`.
6. **How does TPC query a polymorphic set?** `UNION ALL` across all concrete tables with NULL placeholders.
7. **Why can't TPC use identity columns for keys?** Each table's identity is independent, so keys would collide across types; use a shared sequence, explicit ids or GUIDs.
8. **Which strategy is fastest generally?** TPH for most workloads; TPC is good when querying concrete types; TPT is usually slowest.
9. **What does `OfType<T>()` do in TPH?** Adds a `WHERE` on the discriminator for `T` and its subtypes.
10. **Can another table have an FK to the base type in TPC?** Not enforced in the database, because there is no base table.
11. **Can the base class be abstract?** Yes; EF never instantiates it and, in TPH/TPC, it gets no discriminator value/table.
12. **How do you share audit columns without database inheritance?** Use a C# base class that is not mapped as an entity type; its properties are mapped into each entity's own table.
13. **When would you avoid inheritance altogether?** When the differences are small: a single entity with a type enum and an owned or JSON details object is simpler.
