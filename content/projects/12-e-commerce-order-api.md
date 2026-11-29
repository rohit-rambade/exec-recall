# E-commerce Order API

A production-shaped backend for an online shop: catalogue, cart, checkout, payments through a mock provider, inventory reservation and an order state machine. It is a strong portfolio project because every hard problem in it (double charges, overselling, lost events) is one interviewers ask about.

| | |
| --- | --- |
| **Level** | Advanced |
| **Time** | 3–4 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core (controllers or minimal APIs), EF Core 10, SQL Server 2022, Redis (optional), xUnit, Testcontainers, Docker Compose |
| **You'll practise** | Clean Architecture, domain events, outbox pattern, idempotency keys, optimistic concurrency, transactions, JWT roles, integration testing |

## 1. What You'll Build

An HTTP API that a shop front end (or Postman) can drive end to end:

1. A customer browses a cached product catalogue and adds items to a cart.
2. Checkout turns the cart into an order, reserves stock and creates a payment intent with a **mock payment provider** (a second small API in the same solution).
3. The provider calls back with a **webhook** (`payment.succeeded` / `payment.failed`). The order moves from `Pending` to `Paid`, and an `OrderPaid` event is written to an **outbox** in the same transaction.
4. A background worker publishes outbox messages (email confirmation, warehouse notification) and releases expired reservations.
5. Admins ship, deliver, cancel and refund orders. Every transition is checked by a state machine.

```text
Shop.sln
├─ src/
│  ├─ Shop.Domain/          entities, value objects, OrderStatus state machine, domain events (no dependencies)
│  ├─ Shop.Application/     use cases (commands/queries), interfaces (IAppDbContext, IPaymentGateway, IClock)
│  ├─ Shop.Infrastructure/  EF Core DbContext, configurations, outbox, payment gateway client, Redis cache
│  ├─ Shop.Api/             endpoints, auth, ProblemDetails, webhook endpoint, DI wiring
│  ├─ Shop.Worker/          outbox publisher + reservation expiry (or a hosted service inside Shop.Api)
│  └─ MockPay.Api/          fake payment provider that sends signed webhooks
├─ tests/
│  ├─ Shop.Domain.Tests/
│  └─ Shop.Api.IntegrationTests/   Testcontainers SQL Server
└─ docker-compose.yml
```

## 2. Features

**Must have**

- Catalogue: products, categories, prices in minor units or `decimal(18,2)`, stock on hand; public read endpoints with paging and filtering.
- Cart per customer: add, update quantity, remove, view totals.
- Checkout: validates cart, snapshots prices into order lines, reserves stock, creates a payment with the mock provider.
- `Idempotency-Key` header on checkout and payment creation, so a retried request never creates a second order or charge.
- Webhook endpoint that verifies an HMAC signature and is itself idempotent (providers retry).
- Order state machine: `Pending → Paid → Shipped → Delivered`, plus `Pending → Cancelled` and `Paid/Shipped → Refunded`. Illegal transitions return `409 Conflict`.
- Inventory reservation with expiry (for example 15 minutes) and optimistic concurrency on stock rows.
- Domain events raised by aggregates; `OrderPaid` stored in an outbox table and published by a background service.
- JWT auth with `Customer` and `Admin` roles; customers only see their own orders.
- ProblemDetails for every error, structured logging with order id and correlation id.

**Nice to have**

- Redis cache for catalogue reads with tag-style invalidation on product updates (or `HybridCache`).
- Discount codes with usage limits (another concurrency exercise).
- Partial refunds and a refund ledger.
- OpenAPI document with example payloads and auth configured.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Solution layout, dependency direction | Clean Architecture & Project Design |
| Entities, DbContext, migrations, concurrency tokens | Entity Framework Core with SQL Server, EF Core in Depth |
| Transactions, isolation levels, row locking | Transactions & ACID |
| Request/response contracts | DTOs & Mapping, Validation |
| Error responses and 409s | Error Handling |
| JWT, roles, resource-based checks | Authentication with JWT, Authorization |
| Outbox publisher, reservation expiry | Background Services |
| Calling the payment provider with resilience | Calling Other APIs |
| Catalogue caching | Caching |
| State machine with records and switch expressions | Pattern Matching, Immutability & Records |
| Testcontainers, WebApplicationFactory | Testing Web APIs |
| Docker images, compose | Deployment |

## 4. Data Model

```mermaid
erDiagram
    CATEGORY ||--o{ PRODUCT : contains
    PRODUCT ||--o{ CART_ITEM : "added as"
    CART ||--o{ CART_ITEM : has
    CUSTOMER ||--|| CART : owns
    CUSTOMER ||--o{ ORDER : places
    ORDER ||--|{ ORDER_LINE : has
    PRODUCT ||--o{ ORDER_LINE : "sold as"
    ORDER ||--o{ PAYMENT : "paid by"
    ORDER ||--o{ STOCK_RESERVATION : holds
    PRODUCT ||--o{ STOCK_RESERVATION : reserves
    IDEMPOTENCY_RECORD }o--|| CUSTOMER : "sent by"
    OUTBOX_MESSAGE }o--|| ORDER : "about"
```

Core domain types (the `Order` aggregate owns lines and enforces transitions):

```csharp
namespace Shop.Domain.Orders;

public enum OrderStatus { Pending, Paid, Shipped, Delivered, Cancelled, Refunded }

public sealed class Order : AggregateRoot
{
    private readonly List<OrderLine> _lines = [];

    public Guid Id { get; private set; } = Guid.CreateVersion7();
    public Guid CustomerId { get; private set; }
    public OrderStatus Status { get; private set; } = OrderStatus.Pending;
    public decimal Total { get; private set; }
    public DateTimeOffset CreatedAt { get; private set; }
    public byte[] RowVersion { get; private set; } = [];
    public IReadOnlyList<OrderLine> Lines => _lines;

    private Order() { } // EF Core

    public static Order Create(Guid customerId, IEnumerable<OrderLine> lines, DateTimeOffset now)
    {
        var order = new Order { CustomerId = customerId, CreatedAt = now };
        order._lines.AddRange(lines);
        if (order._lines.Count == 0) throw new DomainException("An order needs at least one line.");
        order.Total = order._lines.Sum(l => l.UnitPrice * l.Quantity);
        order.Raise(new OrderPlaced(order.Id, customerId, order.Total));
        return order;
    }
}

public sealed record OrderLine(Guid ProductId, string ProductName, decimal UnitPrice, int Quantity);
```

```csharp
namespace Shop.Domain.Catalogue;

public sealed class Product
{
    public Guid Id { get; init; } = Guid.CreateVersion7();
    public required string Sku { get; init; }
    public required string Name { get; set; }
    public decimal Price { get; set; }
    public int StockOnHand { get; set; }
    public int StockReserved { get; set; }
    public int Available => StockOnHand - StockReserved;
    public byte[] RowVersion { get; set; } = [];   // [Timestamp] / IsRowVersion()
}

public sealed record StockReservation(Guid Id, Guid OrderId, Guid ProductId, int Quantity, DateTimeOffset ExpiresAt);
public sealed record IdempotencyRecord(string Key, Guid CustomerId, string RequestHash, int StatusCode, string ResponseBody, DateTimeOffset CreatedAt);
public sealed record OutboxMessage(Guid Id, string Type, string Payload, DateTimeOffset OccurredAt, DateTimeOffset? ProcessedAt, int Attempts);
```

`Guid.CreateVersion7()` (.NET 9+) gives time-ordered GUIDs, which fragment a clustered index far less than random ones.

## 5. API Endpoints

| Verb | Route | Role | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/products?category=&q=&page=&pageSize=` | Anonymous | Cached |
| `GET` | `/api/products/{id}` | Anonymous | Cached |
| `POST` / `PUT` | `/api/admin/products[/{id}]` | Admin | Invalidates cache |
| `GET` | `/api/cart` | Customer | |
| `PUT` | `/api/cart/items/{productId}` | Customer | Body: `{ "quantity": 2 }`; 0 removes |
| `POST` | `/api/checkout` | Customer | Requires `Idempotency-Key`; returns `201` + order + payment redirect URL |
| `GET` | `/api/orders` / `/api/orders/{id}` | Customer (own) / Admin | |
| `POST` | `/api/orders/{id}/cancel` | Customer (if Pending) / Admin | Releases reservation |
| `POST` | `/api/admin/orders/{id}/ship` | Admin | Body: carrier, tracking no. |
| `POST` | `/api/admin/orders/{id}/deliver` | Admin | |
| `POST` | `/api/admin/orders/{id}/refund` | Admin | Calls provider refund |
| `POST` | `/api/webhooks/mockpay` | Anonymous + HMAC | Idempotent on provider event id |
| `POST` | `MockPay: /payments` | API key | Creates a payment intent |
| `POST` | `MockPay: /payments/{id}/simulate?outcome=succeeded` | Dev only | Triggers the webhook |

## 6. Step-by-Step Build Plan

### Milestone 1: Solution skeleton and catalogue

Create the projects with references pointing inward only (Api → Application → Domain; Infrastructure → Application). Add the `DbContext`, product configuration and a seed.

```csharp
// Shop.Infrastructure/Persistence/Configurations/ProductConfiguration.cs
internal sealed class ProductConfiguration : IEntityTypeConfiguration<Product>
{
    public void Configure(EntityTypeBuilder<Product> b)
    {
        b.HasIndex(p => p.Sku).IsUnique();
        b.Property(p => p.Price).HasPrecision(18, 2);
        b.Property(p => p.RowVersion).IsRowVersion();
        b.ToTable(t => t.HasCheckConstraint("CK_Product_Stock", "StockReserved >= 0 AND StockReserved <= StockOnHand"));
    }
}
```

**Done when** products can be listed with paging and the database rejects a negative stock value even if your code has a bug.

### Milestone 2: Auth and cart

Issue JWTs from a simple `/api/auth/login` (seeded users) or use `dotnet user-jwts` in development. Add `Customer` and `Admin` policies. The cart reads the customer id from the `sub` claim, never from the body.

**Done when** a customer cannot read another customer's cart or order (test it).

### Milestone 3: Order aggregate and state machine

Keep transitions in one place. A switch on a tuple makes illegal moves obvious:

```csharp
public void TransitionTo(OrderStatus next, DateTimeOffset now)
{
    var allowed = (Status, next) switch
    {
        (OrderStatus.Pending, OrderStatus.Paid)       => true,
        (OrderStatus.Pending, OrderStatus.Cancelled)  => true,
        (OrderStatus.Paid, OrderStatus.Shipped)       => true,
        (OrderStatus.Paid, OrderStatus.Refunded)      => true,
        (OrderStatus.Shipped, OrderStatus.Delivered)  => true,
        (OrderStatus.Shipped, OrderStatus.Refunded)   => true,
        _ => false
    };
    if (!allowed) throw new InvalidTransitionException(Status, next);

    var previous = Status;
    Status = next;
    Raise(next switch
    {
        OrderStatus.Paid => new OrderPaid(Id, CustomerId, Total, now),
        _ => new OrderStatusChanged(Id, previous, next, now)
    });
}
```

Map `InvalidTransitionException` to `409` in your exception handler (`IExceptionHandler`).

**Done when** unit tests cover every legal transition and a representative set of illegal ones (a `[Theory]` over the full matrix is nice).

### Milestone 4: Checkout, reservation and idempotency

Checkout runs in one transaction: load cart, create order, increment `StockReserved` on each product, insert reservations, save. Two customers buying the last item race on the product's `RowVersion`; the loser gets `DbUpdateConcurrencyException`, which you retry once and then turn into `409 Out of stock`.

```csharp
public async Task<CheckoutResult> Handle(CheckoutCommand cmd, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);

    var cart = await db.Carts.Include(c => c.Items).SingleAsync(c => c.CustomerId == cmd.CustomerId, ct);
    var ids = cart.Items.Select(i => i.ProductId).ToList();
    var products = await db.Products.Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, ct);

    foreach (var item in cart.Items)
    {
        var p = products[item.ProductId];
        if (p.Available < item.Quantity) return CheckoutResult.OutOfStock(p.Sku);
        p.StockReserved += item.Quantity;        // RowVersion guards the race
    }

    var order = Order.Create(cmd.CustomerId,
        cart.Items.Select(i => new OrderLine(i.ProductId, products[i.ProductId].Name, products[i.ProductId].Price, i.Quantity)),
        clock.UtcNow);
    db.Orders.Add(order);
    // add StockReservation rows with ExpiresAt = now + 15 min, clear the cart ...

    await db.SaveChangesAsync(ct);
    await tx.CommitAsync(ct);
    return CheckoutResult.Created(order);
}
```

Idempotency as an endpoint filter: look up `(customerId, key)`; if found with the same request hash, replay the stored response; if found with a different hash, return `422`; otherwise run the handler and store the response. Put a unique index on `(CustomerId, Key)` so two simultaneous retries cannot both execute.

**Done when** sending the same checkout request twice with the same key returns the same order id and only one order exists.

### Milestone 5: Mock payment provider and webhooks

`MockPay.Api` stores payment intents in memory and, on `simulate`, POSTs a signed event to the shop:

```csharp
var body = JsonSerializer.Serialize(evt);
var sig = Convert.ToHexString(HMACSHA256.HashData(secretBytes, Encoding.UTF8.GetBytes(body)));
request.Headers.Add("X-MockPay-Signature", sig);
```

The shop's webhook endpoint reads the raw body, recomputes the HMAC, compares with `CryptographicOperations.FixedTimeEquals`, then records the provider's event id in a `ProcessedWebhooks` table (unique key) before acting. A duplicate delivery hits the unique key and returns `200` without doing anything.

Call the provider through a typed `HttpClient` with the standard resilience handler (`AddStandardResilienceHandler()` from `Microsoft.Extensions.Http.Resilience`) and pass your own idempotency key to the provider too.

**Done when** delivering the same webhook three times leaves the order `Paid` once, with one `OrderPaid` outbox row.

### Milestone 6: Domain events and the outbox

Aggregates collect events in a list. An EF Core `SaveChangesInterceptor` (or an override of `SaveChangesAsync`) converts them to `OutboxMessage` rows in the same `SaveChanges` call, so the state change and the event commit atomically.

```csharp
public sealed class OutboxInterceptor(TimeProvider clock) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData e, InterceptionResult<int> result, CancellationToken ct = default)
    {
        var ctx = e.Context!;
        var events = ctx.ChangeTracker.Entries<AggregateRoot>()
            .SelectMany(x => x.Entity.DequeueEvents()).ToList();

        ctx.Set<OutboxMessage>().AddRange(events.Select(ev => new OutboxMessage(
            Guid.CreateVersion7(), ev.GetType().Name, JsonSerializer.Serialize(ev, ev.GetType()),
            clock.GetUtcNow(), null, 0)));

        return base.SavingChangesAsync(e, result, ct);
    }
}
```

A `BackgroundService` polls every few seconds for unprocessed rows (`ORDER BY OccurredAt`, `TOP (50)`), dispatches them to handlers (send email via a fake `IEmailSender`, notify warehouse), and marks them processed. If several worker instances run, claim rows with `UPDATE ... OUTPUT` or `WITH (UPDLOCK, READPAST)` so two workers never take the same row. Handlers must be idempotent: the outbox guarantees at-least-once, not exactly-once.

**Done when** killing the API between saving the order and sending the email still results in the email being sent after restart.

### Milestone 7: Reservation expiry, admin flows, caching

A second hosted service releases reservations past `ExpiresAt` for orders still `Pending` and cancels those orders. Admin ship/deliver/refund endpoints call `TransitionTo`. Cache catalogue reads (output caching with tags, `HybridCache`, or `IDistributedCache` on Redis) and evict on product updates.

**Done when** an abandoned checkout returns its stock after the expiry window and product edits appear immediately on the next read.

## 7. Stretch Goals

- Replace polling with a real broker (RabbitMQ) and publish `OrderPaid` to it from the outbox; add an inbox table on the consumer side.
- Pessimistic alternative: reserve stock with a single `UPDATE Products SET StockReserved += @q WHERE Id = @id AND StockOnHand - StockReserved >= @q` and check rows affected. Compare it with the RowVersion approach under load.
- Split the payment flow into a saga with compensation (refund if shipping fails).
- Load test checkout with k6 or NBomber and report how many oversells occur (target: zero).
- Multi-currency prices with a `Money` value object.
- Rate limit checkout per customer.

## 8. Testing & Deployment

- **Domain tests:** state machine matrix, order total calculation, `Order.Create` guards.
- **Integration tests:** `WebApplicationFactory<Program>` plus a Testcontainers SQL Server container (`Testcontainers.MsSql`). Start the container once per test collection, apply migrations, reset data between tests (Respawn works well).

```csharp
public sealed class ApiFactory : WebApplicationFactory<Program>, IAsyncLifetime
{
    private readonly MsSqlContainer _db = new MsSqlBuilder().Build();

    protected override void ConfigureWebHost(IWebHostBuilder builder) =>
        builder.UseSetting("ConnectionStrings:Shop", _db.GetConnectionString());

    public Task InitializeAsync() => _db.StartAsync();
    public new Task DisposeAsync() => _db.DisposeAsync().AsTask();
}
```

  The exact `MsSqlBuilder` constructor signature and `IAsyncLifetime` return types differ between Testcontainers and xUnit versions (xUnit v3 uses `ValueTask`), so check the versions you install.
- **Concurrency test:** fire 20 parallel checkouts for a product with stock 5 and assert exactly 5 succeed.
- **Webhook tests:** bad signature returns `401`; duplicate event id is a no-op.
- **Docker Compose:** services for `sqlserver` (`mcr.microsoft.com/mssql/server:2022-latest`), `redis`, `shop-api`, `mockpay-api`, with health checks so the API waits for SQL Server.

```bash
docker compose up --build
curl -X POST http://localhost:8080/api/checkout -H "Authorization: Bearer $TOKEN" -H "Idempotency-Key: 7b1c..."
```

## 9. Show It Off

- README with the architecture diagram, the state machine diagram (mermaid `stateDiagram-v2`) and a sequence diagram of checkout → webhook → outbox → email.
- Record a short demo: checkout, simulate payment, watch the order flip to `Paid` and the outbox row get processed in the logs.
- Include the concurrency test output showing zero oversells.

Interview talking points:

1. Why the outbox pattern: the database write and the event must commit together, and a distributed transaction is not available.
2. How idempotency keys and unique constraints together make retries safe at both the client and webhook boundaries.
3. Optimistic concurrency (RowVersion) versus a conditional `UPDATE` for stock, and when each wins.
4. Why the state machine lives in the domain, not the controller, and how it maps to HTTP `409`.
5. What Clean Architecture bought you, and where you deliberately bent it (for example using `DbContext` directly in handlers).

## 10. Checklist

- [ ] Solution layout with inward-only project references
- [ ] Catalogue endpoints with paging, unique SKU and stock check constraint
- [ ] JWT auth with Customer and Admin roles, ownership checks
- [ ] Cart endpoints using the caller's identity
- [ ] Order aggregate with state machine and full transition tests
- [ ] Transactional checkout with stock reservation and concurrency handling
- [ ] Idempotency-Key filter with stored responses and unique index
- [ ] Mock payment provider with signed webhooks
- [ ] Idempotent webhook endpoint
- [ ] Domain events written to the outbox in the same transaction
- [ ] Outbox publisher and reservation-expiry background services
- [ ] Catalogue caching with invalidation
- [ ] Testcontainers integration tests including a parallel checkout test
- [ ] Docker Compose stack and README with diagrams
