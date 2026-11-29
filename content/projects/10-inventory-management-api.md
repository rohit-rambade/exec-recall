# Inventory Management API

A stock-control backend for a business with several warehouses: products, stock levels, stock movements, purchase orders and low-stock alerts. It is the project where correctness under concurrency matters: two people adjusting the same stock at once must never produce a wrong number or negative stock.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 2–3 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, EF Core 10, SQL Server 2022, xUnit |
| **You'll practise** | Domain rules in entities, transactions, optimistic concurrency with `rowversion`, stored procedures or reporting queries, background services, unit testing business rules |

## 1. What You'll Build

```text
Supplier ──PO──► Warehouse A ──transfer──► Warehouse B ──sale/issue──► out
                    │                          │
                    └── StockLevel (qty) ──────┘   every change = one StockMovement row
```

- A **product** (SKU, name, unit cost, reorder level) is stocked in one or more **warehouses**.
- A **stock level** row holds the current quantity of one product in one warehouse.
- Every change creates an immutable **stock movement**: `Receipt`, `Issue`, `TransferOut`/`TransferIn`, `Adjustment`. The movement log is the audit trail; the stock level is a fast running total.
- **Purchase orders** move from `Draft` to `Submitted` to `Received` (fully or partly); receiving creates receipt movements.
- A background service checks levels against reorder points and emails the purchasing team (a fake sender that logs or writes to a folder).

The two hard rules: **stock can never go negative**, and **a transfer is all or nothing**.

## 2. Features

**Must have**

- CRUD for products and warehouses.
- Stock by product (across warehouses) and by warehouse.
- Receive, issue and adjust stock (adjustment requires a reason).
- Transfer between warehouses in one transaction.
- Optimistic concurrency on stock levels using `rowversion`; a stale update returns `409 Conflict`.
- Purchase orders with lines; receive a PO (partial receipts allowed).
- Movement history with filtering by product, warehouse, type and date range, paged.
- Stock valuation report (quantity × unit cost per warehouse and in total) via a stored procedure or an EF Core query.
- Low-stock background service sending (fake) email alerts, without spamming the same alert every run.
- Unit tests for domain rules.

**Nice to have**

- Reserved stock for open orders (`OnHand`, `Reserved`, `Available`).
- Stock count (stock-take) workflow: freeze, count, post differences as adjustments.
- CSV export of the valuation report.
- Weighted average cost instead of a fixed unit cost.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Entities with behaviour, encapsulation | OOP, Classes & Objects, Abstraction & Interfaces |
| Domain exceptions and error mapping | Exception Handling, Error Handling |
| Relationships, concurrency tokens | EF Core in Depth |
| Transactions and isolation | Transactions & ACID |
| Reporting SQL, grouping | Aggregates, GROUP BY & HAVING, Window Functions |
| Calling a stored procedure from EF Core | Stored Procedures |
| `BackgroundService`, scopes | Background Services |
| Paging movement history | Filtering, Sorting & Pagination |
| Unit and integration tests | Testing Web APIs |
| Layering the domain | Clean Architecture & Project Design |

## 4. Data Model

```mermaid
erDiagram
    PRODUCT ||--o{ STOCK_LEVEL : "stocked as"
    WAREHOUSE ||--o{ STOCK_LEVEL : holds
    PRODUCT ||--o{ STOCK_MOVEMENT : "moved in"
    WAREHOUSE ||--o{ STOCK_MOVEMENT : "moved at"
    SUPPLIER ||--o{ PURCHASE_ORDER : receives
    PURCHASE_ORDER ||--|{ PO_LINE : contains
    PRODUCT ||--o{ PO_LINE : ordered
    PRODUCT {
        int Id PK
        string Sku UK
        string Name
        decimal UnitCost
        int ReorderLevel
        int ReorderQty
    }
    WAREHOUSE {
        int Id PK
        string Code UK
        string Name
    }
    STOCK_LEVEL {
        int ProductId PK
        int WarehouseId PK
        int Quantity
        binary RowVersion
        datetime LastAlertAt
    }
    STOCK_MOVEMENT {
        long Id PK
        int ProductId FK
        int WarehouseId FK
        int Type
        int Quantity
        string Reference
        string Reason
        datetime OccurredAt
        string CorrelationId
    }
    SUPPLIER {
        int Id PK
        string Name
        string Email
    }
    PURCHASE_ORDER {
        int Id PK
        int SupplierId FK
        int WarehouseId FK
        int Status
        datetime CreatedAt
    }
    PO_LINE {
        int Id PK
        int PurchaseOrderId FK
        int ProductId FK
        int QtyOrdered
        int QtyReceived
        decimal UnitCost
    }
```

Put the rules inside the entity so no endpoint can bypass them.

```csharp
// Domain/StockLevel.cs
namespace Inventory.Domain;

public class InsufficientStockException(string sku, int requested, int available)
    : Exception($"Cannot remove {requested} of {sku}: only {available} available.");

public class StockLevel
{
    public int ProductId { get; private set; }
    public Product? Product { get; private set; }
    public int WarehouseId { get; private set; }
    public Warehouse? Warehouse { get; private set; }
    public int Quantity { get; private set; }
    public byte[] RowVersion { get; private set; } = [];
    public DateTime? LastAlertAt { get; set; }

    private StockLevel() { }   // for EF Core
    public StockLevel(int productId, int warehouseId) => (ProductId, WarehouseId) = (productId, warehouseId);

    public StockMovement Add(int qty, MovementType type, string? reference, DateTime now)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(qty);
        Quantity += qty;
        return StockMovement.Create(ProductId, WarehouseId, type, +qty, reference, now);
    }

    public StockMovement Remove(int qty, MovementType type, string? reference, DateTime now)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(qty);
        if (qty > Quantity) throw new InsufficientStockException(Product?.Sku ?? $"#{ProductId}", qty, Quantity);
        Quantity -= qty;
        return StockMovement.Create(ProductId, WarehouseId, type, -qty, reference, now);
    }

    public bool IsBelowReorderLevel(int reorderLevel) => Quantity <= reorderLevel;
}

public enum MovementType { Receipt, Issue, TransferOut, TransferIn, Adjustment }
```

```csharp
b.Entity<StockLevel>(s =>
{
    s.HasKey(x => new { x.ProductId, x.WarehouseId });
    s.Property(x => x.RowVersion).IsRowVersion();
    s.ToTable(t => t.HasCheckConstraint("CK_StockLevel_NonNegative", "[Quantity] >= 0"));
});
b.Entity<Product>().Property(p => p.UnitCost).HasPrecision(18, 2);
b.Entity<StockMovement>().HasIndex(m => new { m.ProductId, m.WarehouseId, m.OccurredAt });
```

The rule lives in two places on purpose: the entity gives a friendly error, the `CHECK` constraint is the last line of defence against any code path (or raw SQL) that forgets the rule.

## 5. API Endpoints

| Verb | Route | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET/POST` | `/api/products` | List / create | `200` / `201` | `400`, `409` SKU |
| `GET/PUT` | `/api/products/{id}` | Read / update | `200` / `204` | `404` |
| `GET` | `/api/products/{id}/stock` | Quantity per warehouse + total | `200` | `404` |
| `GET/POST` | `/api/warehouses` | List / create | `200` / `201` | `400` |
| `GET` | `/api/warehouses/{id}/stock` | All products in a warehouse (paged) | `200` | `404` |
| `POST` | `/api/stock/receive` | Add stock | `200` | `400`, `404`, `409` |
| `POST` | `/api/stock/issue` | Remove stock | `200` | `400`, `404`, `409`, `422` insufficient |
| `POST` | `/api/stock/adjust` | Correct stock with reason (`+` or `-`) | `200` | `400`, `409`, `422` |
| `POST` | `/api/stock/transfer` | Move between warehouses | `200` | `400`, `409`, `422` |
| `GET` | `/api/movements` | History (filters, paged) | `200` | `400` |
| `GET/POST` | `/api/purchase-orders` | List / create draft | `200` / `201` | `400` |
| `POST` | `/api/purchase-orders/{id}/submit` | Submit | `200` | `404`, `409` |
| `POST` | `/api/purchase-orders/{id}/receive` | Receive lines (partial allowed) | `200` | `400`, `404`, `409` |
| `GET` | `/api/reports/valuation?warehouseId=` | Stock valuation | `200` | - |
| `GET` | `/api/reports/low-stock` | Items at or below reorder level | `200` | - |

Stock-changing requests carry the `rowVersion` the client last saw (base64), so stale updates are detected. Use `422 Unprocessable Entity` (or `409`) for "not enough stock" and document which.

## 6. Step-by-Step Build Plan

### Milestone 1: Schema and seed data

Entities, configuration, a migration, and seed data: 3 warehouses, 20 products, opening stock. Use `HasData` or a seeding endpoint in Development.

**Done when:** the database has the check constraint and `rowversion` column (verify in SSMS).

### Milestone 2: Domain rules with unit tests first

Before any endpoint, test the entity: removing more than available throws, zero or negative quantities throw, `Add` then `Remove` returns to the start, each call returns a movement with the right sign.

```csharp
[Fact]
public void Remove_more_than_available_throws_and_leaves_quantity_unchanged()
{
    var level = new StockLevel(productId: 1, warehouseId: 1);
    level.Add(5, MovementType.Receipt, "PO-1", Now);

    Assert.Throws<InsufficientStockException>(() => level.Remove(6, MovementType.Issue, "SO-9", Now));
    Assert.Equal(5, level.Quantity);
}
```

**Done when:** domain tests pass without a database.

### Milestone 3: Receive, issue, adjust with optimistic concurrency

```csharp
public record IssueStockRequest(int ProductId, int WarehouseId, int Quantity, string? Reference, string RowVersion);

stock.MapPost("/issue", async (IssueStockRequest req, InventoryDbContext db, TimeProvider clock, CancellationToken ct) =>
{
    var level = await db.StockLevels.Include(s => s.Product)
        .SingleOrDefaultAsync(s => s.ProductId == req.ProductId && s.WarehouseId == req.WarehouseId, ct);
    if (level is null) return Results.NotFound();

    // Tell EF which version the client saw; the UPDATE will include WHERE RowVersion = @original.
    db.Entry(level).Property(s => s.RowVersion).OriginalValue = Convert.FromBase64String(req.RowVersion);

    var movement = level.Remove(req.Quantity, MovementType.Issue, req.Reference, clock.GetUtcNow().UtcDateTime);
    db.StockMovements.Add(movement);
    await db.SaveChangesAsync(ct);   // DbUpdateConcurrencyException if someone else changed it

    return Results.Ok(new StockLevelDto(level.ProductId, level.WarehouseId, level.Quantity,
                                        Convert.ToBase64String(level.RowVersion)));
});
```

Map exceptions centrally with an `IExceptionHandler`: `DbUpdateConcurrencyException` to `409` ("stock changed since you loaded it, reload and retry"), `InsufficientStockException` to `422`. For machine-to-machine callers that don't hold a version, an alternative is a server-side retry loop: reload, reapply, save, up to 3 times.

**Done when:** two requests with the same `rowVersion` result in one `200` and one `409`, and quantities are correct.

### Milestone 4: Transfers in a transaction

A transfer touches two stock levels and writes two movements. One `SaveChangesAsync` call is already atomic, so for the basic case you do not need an explicit transaction. You need one when the work spans several `SaveChanges` calls or mixes EF with raw SQL.

```csharp
public async Task<TransferResult> TransferAsync(TransferRequest req, CancellationToken ct)
{
    if (req.FromWarehouseId == req.ToWarehouseId) throw new ArgumentException("Source and target must differ.");

    var strategy = db.Database.CreateExecutionStrategy();   // required if EnableRetryOnFailure is on
    return await strategy.ExecuteAsync(async () =>
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var now = clock.GetUtcNow().UtcDateTime;
        var correlation = Guid.NewGuid().ToString("N");

        var from = await GetLevelAsync(req.ProductId, req.FromWarehouseId, ct)
                   ?? throw new InsufficientStockException($"#{req.ProductId}", req.Quantity, 0);
        var to = await GetOrCreateLevelAsync(req.ProductId, req.ToWarehouseId, ct);

        var outMove = from.Remove(req.Quantity, MovementType.TransferOut, req.Reference, now);
        var inMove  = to.Add(req.Quantity, MovementType.TransferIn, req.Reference, now);
        outMove.CorrelationId = inMove.CorrelationId = correlation;
        db.StockMovements.AddRange(outMove, inMove);

        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return new TransferResult(correlation, from.Quantity, to.Quantity);
    });
}
```

Watch for deadlocks when two transfers run in opposite directions (A to B and B to A at once). Loading the two rows in a consistent order (lower warehouse ID first) avoids most of them.

**Done when:** a transfer that would make the source negative changes nothing in either warehouse, and successful transfers produce two movements with the same correlation ID.

### Milestone 5: Purchase orders

Model the status workflow (`Draft` to `Submitted` to `PartiallyReceived` to `Received`, or `Cancelled`) as methods on `PurchaseOrder`. Receiving takes a list of `(lineId, qty)`, rejects receiving more than ordered minus already received, adds stock and writes `Receipt` movements referencing `PO-{id}`, all in one save.

**Done when:** receiving 6 of 10 sets the PO to `PartiallyReceived`, receiving the other 4 sets `Received`, and receiving one more returns `409`.

### Milestone 6: Movement history and valuation report

History: filter by product, warehouse, type and date range, sort by `OccurredAt DESC, Id DESC`, page with a page-size cap.

Valuation: either a LINQ query or a stored procedure. Writing both is a good exercise.

```sql
CREATE OR ALTER PROCEDURE dbo.usp_StockValuation
    @WarehouseId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT w.Code AS WarehouseCode,
           p.Sku,
           p.Name,
           s.Quantity,
           p.UnitCost,
           CAST(s.Quantity * p.UnitCost AS DECIMAL(18,2)) AS Value,
           SUM(s.Quantity * p.UnitCost) OVER (PARTITION BY w.Id) AS WarehouseTotal
    FROM dbo.StockLevels s
    JOIN dbo.Products   p ON p.Id = s.ProductId
    JOIN dbo.Warehouses w ON w.Id = s.WarehouseId
    WHERE s.Quantity > 0
      AND (@WarehouseId IS NULL OR s.WarehouseId = @WarehouseId)
    ORDER BY w.Code, Value DESC;
END
```

Create the procedure in a migration with `migrationBuilder.Sql(...)`, then call it:

```csharp
public record ValuationRow(string WarehouseCode, string Sku, string Name, int Quantity,
                           decimal UnitCost, decimal Value, decimal WarehouseTotal);

var rows = await db.Database
    .SqlQuery<ValuationRow>($"EXEC dbo.usp_StockValuation @WarehouseId = {warehouseId}")
    .ToListAsync(ct);
```

The equivalent LINQ (`GroupBy` warehouse, `Sum(s => s.Quantity * s.Product!.UnitCost)`) is easier to test and refactor; the procedure gives you window functions and a stable plan. Note the trade-off in your README.

**Done when:** the report total matches a hand calculation on seed data.

### Milestone 7: Low-stock alert background service

```csharp
public sealed class LowStockAlertService(IServiceScopeFactory scopes, ILogger<LowStockAlertService> log,
    TimeProvider clock) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(15));
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<InventoryDbContext>();
                var email = scope.ServiceProvider.GetRequiredService<IEmailSender>();
                var now = clock.GetUtcNow().UtcDateTime;

                var low = await db.StockLevels.Include(s => s.Product).Include(s => s.Warehouse)
                    .Where(s => s.Quantity <= s.Product!.ReorderLevel
                             && (s.LastAlertAt == null || s.LastAlertAt < now.AddHours(-24)))
                    .ToListAsync(stoppingToken);

                if (low.Count > 0)
                {
                    await email.SendAsync("purchasing@example.com", $"{low.Count} items low on stock",
                        BuildBody(low), stoppingToken);
                    low.ForEach(s => s.LastAlertAt = now);
                    await db.SaveChangesAsync(stoppingToken);
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Low-stock check failed");   // never let one failure kill the service
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
```

`FakeEmailSender` implements `IEmailSender` by logging, or by writing `.eml` files to a folder so you can open them. Saving `LastAlertAt` touches the `rowversion`, so a user editing that row at the same moment will get a `409`; consider storing alert state in a separate table to avoid that.

**Done when:** issuing stock below the reorder level produces one alert within the interval and no duplicate for 24 hours.

## 7. Stretch Goals

- Reservations: `Reserved` quantity, `Available = Quantity - Reserved`, reserve on order creation, release on cancel.
- Event sourcing light: rebuild stock levels from the movement log and compare with the stored totals (a nightly reconciliation job).
- Use the outbox pattern so alerts are only sent for committed changes.
- Batch/lot and expiry tracking (FEFO: first expiry, first out).
- Barcode scanning front end (Blazor) for warehouse staff.
- Pessimistic locking alternative with `UPDLOCK, ROWLOCK` hints, compared with `rowversion` under load.

## 8. Testing & Deployment

- **Unit tests:** `StockLevel` and `PurchaseOrder` rules (negative stock, over-receiving, invalid transitions), valuation maths.
- **Integration tests on real SQL Server** (Testcontainers): concurrency `409`, transfer rollback, the check constraint rejecting raw-SQL negatives, the stored procedure output.
- **Concurrency test:** fire 50 parallel issue requests of 1 unit against stock of 20, retrying on `409`; assert exactly 20 succeed and stock ends at 0.
- **Background service test:** call the check logic directly with a fake `TimeProvider` and a recording `IEmailSender`; do not wait on real timers.
- **Deploy:** Azure SQL plus App Service or a container. With several instances, the alert service runs on each one; use a distributed lock or run it as a separate worker.

## 9. Show It Off

- README: movement diagram, the "two rules" and how each is enforced, and the concurrency test result.
- Include a `.http` file with a scripted scenario: receive, transfer, issue too much, see `422`.

Interview talking points:

1. Why stock levels plus an immutable movement log, rather than either alone.
2. Optimistic concurrency with `rowversion`: how EF Core detects conflicts and why the client sends the version.
3. When a single `SaveChanges` is enough and when you need an explicit transaction and execution strategy.
4. Domain rule in the entity and a `CHECK` constraint in the database: defence in depth.
5. Making a background job idempotent (no duplicate alerts) and safe to scale out.

## 10. Checklist

- [ ] Schema with composite key, `rowversion` and `CHECK (Quantity >= 0)`
- [ ] Seed data for warehouses, products and opening stock
- [ ] Domain methods with unit tests for every rule
- [ ] Receive, issue and adjust endpoints writing movements
- [ ] Optimistic concurrency returning `409`; domain errors returning `422`
- [ ] Transfers in a transaction with execution strategy and correlation ID
- [ ] Purchase orders with partial receiving
- [ ] Movement history with filters and paging
- [ ] Valuation report via stored procedure and/or LINQ
- [ ] Low-stock background service with fake email and de-duplication
- [ ] Concurrency integration test on real SQL Server
- [ ] README explaining the rules and trade-offs
