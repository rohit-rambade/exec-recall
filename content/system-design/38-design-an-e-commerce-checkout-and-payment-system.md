# Design an E-commerce Checkout & Payment System

The checkout path of an online store: cart, stock reservation, order creation, charging the customer through a payment service provider, and confirming the order. This is the part of e-commerce where correctness matters more than speed: never oversell, never double charge, and always be able to reconcile money.

## 1. Requirements

**Functional requirements**

- Cart: add/remove items, quantities, price and promotions recalculated at checkout.
- Checkout: address, delivery option, final price, place order.
- Reserve inventory so items are not oversold; release it if payment fails or times out.
- Pay through a payment service provider (PSP) such as Stripe, Razorpay, Adyen or PayPal: cards, UPI, wallets, net banking.
- Order status: pending payment, paid, confirmed, cancelled, refunded.
- Refunds (full and partial), payment webhooks, daily reconciliation with the PSP.
- Flash sales on hot products.

**Non-functional requirements**

| Requirement | Target |
| --- | --- |
| Correctness | No oversell beyond agreed tolerance; no double charge; every rupee accounted for |
| Idempotency | Every retry (client, network, webhook) is safe |
| Availability | Checkout 99.95%+; degrade gracefully when the PSP is slow |
| Latency | Place order under ~1 to 2 s excluding the user's 3-D Secure / UPI approval time |
| Security | PCI-DSS scope minimised; no raw card numbers in our systems |
| Auditability | Immutable ledger and event history |

**Clarifying questions**

- Single seller or a marketplace with many sellers (split payments)? Assume single seller.
- Cash on delivery? Mention as an alternative payment method that skips the charge step.
- Is a small oversell acceptable (backorder) or never? Assume never for limited stock (flash sales).
- Which regions and payment methods? Assume India-first (UPI, cards) plus international cards.

## 2. Capacity Estimation

```text
Normal traffic
  Orders per day                 2 M
  Average                        2 M / 86,400 ~ 23 orders/s
  Peak hour (5x average)         ~116 orders/s
  Cart / browse to order ratio   ~50:1 reads -> ~1,150 cart and product reads/s average

Payment calls
  ~1.2 attempts per order (retries, failed cards)  -> 2.4 M attempts/day ~ 28/s average
  Webhooks: ~2 per payment (authorised, captured)  -> ~4.8 M webhooks/day ~ 56/s average

Flash sale
  Units on sale                  10,000 phones
  Users trying at 12:00:00       2 M
  Requests in the first 10 s     2 M / 10 = 200,000 requests/s at the edge
  Successful orders              at most 10,000 -> 0.5% of attempts succeed

Storage
  Order row + items ~2 KB        2 M x 2 KB = 4 GB/day -> 4 GB x 365 ~ 1.46 TB/year
  Ledger entries ~4 per order x 200 B  -> 2 M x 800 B = 1.6 GB/day ~ 584 GB/year
  Payment events / webhooks raw  ~5 KB x 4.8 M ~ 24 GB/day (keep in cheaper storage)
```

Conclusions: steady-state load is **small** and fits a well-tuned relational database. The difficult parts are **correctness under retries** and **flash-sale spikes** that are four orders of magnitude above normal and must be shaped before they reach the database.

## 3. API Design

```http
POST /api/v1/carts/me/items
{ "sku": "PHN-128-BLK", "qty": 1 }
```

```http
POST /api/v1/checkout
Authorization: Bearer <token>
Idempotency-Key: 2f9d6c1e-8a1b-4c0e-9d77-5b1f0a3e4c21

{ "cartVersion": 17, "addressId": "addr_4", "deliveryOption": "standard",
  "paymentMethod": "upi", "expectedTotal": 64999.00 }
```

```http
HTTP/1.1 201 Created
{
  "orderId": "ord_8812",
  "status": "pending_payment",
  "amount": { "value": 64999.00, "currency": "INR" },
  "payment": {
    "paymentId": "pay_551",
    "provider": "razorpay",
    "clientToken": "order_Nx...",
    "redirectUrl": "https://checkout.psp.example/pay/...",
    "expiresAt": "2026-12-02T10:15:00Z"
  }
}
```

If `expectedTotal` no longer matches (price changed), return `409 price_changed` with the new total so the user confirms again.

```http
POST /api/v1/webhooks/psp            <- called by the PSP, signature header verified
GET  /api/v1/orders/ord_8812         -> status for the "thank you" page (polls until paid or failed)
POST /api/v1/orders/ord_8812/cancel
POST /api/v1/orders/ord_8812/refunds
Idempotency-Key: 61b0...
{ "amount": 1500.00, "reason": "damaged_item" }
```

**Repeating a request with the same `Idempotency-Key`** returns the stored original response (same `orderId`, same `paymentId`) instead of creating a second order.

## 4. Data Model

```sql
CREATE TABLE orders (
    order_id        BIGINT PRIMARY KEY,
    customer_id     BIGINT NOT NULL,
    status          VARCHAR(20) NOT NULL,   -- pending_payment / paid / confirmed / cancelled / refunded
    total_amount    DECIMAL(12,2) NOT NULL,
    currency        CHAR(3) NOT NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    version         INT NOT NULL,
    created_at      DATETIME2 NOT NULL,
    UNIQUE (customer_id, idempotency_key)
);

CREATE TABLE order_items (
    order_id   BIGINT NOT NULL,
    sku        VARCHAR(40) NOT NULL,
    qty        INT NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,     -- price snapshot at checkout
    PRIMARY KEY (order_id, sku)
);

CREATE TABLE inventory (
    sku        VARCHAR(40) PRIMARY KEY,
    on_hand    INT NOT NULL,
    reserved   INT NOT NULL,
    CHECK (reserved >= 0 AND reserved <= on_hand)
);

CREATE TABLE reservations (
    reservation_id BIGINT PRIMARY KEY,
    order_id       BIGINT NOT NULL,
    sku            VARCHAR(40) NOT NULL,
    qty            INT NOT NULL,
    status         VARCHAR(12) NOT NULL,  -- held / committed / released
    expires_at     DATETIME2 NOT NULL
);

CREATE TABLE payments (
    payment_id      BIGINT PRIMARY KEY,
    order_id        BIGINT NOT NULL,
    psp             VARCHAR(20) NOT NULL,
    psp_payment_ref VARCHAR(64) NULL,
    amount          DECIMAL(12,2) NOT NULL,
    status          VARCHAR(20) NOT NULL,  -- created / authorised / captured / failed / refunded
    idempotency_key VARCHAR(64) NOT NULL UNIQUE,
    updated_at      DATETIME2 NOT NULL
);

CREATE TABLE ledger_entries (              -- double entry, append only
    entry_id     BIGINT PRIMARY KEY,
    txn_id       BIGINT NOT NULL,          -- groups the debit and credit lines
    account      VARCHAR(40) NOT NULL,     -- e.g. customer_receivable, psp_clearing, revenue
    direction    CHAR(1) NOT NULL,         -- D or C
    amount       DECIMAL(12,2) NOT NULL,
    created_at   DATETIME2 NOT NULL
);

CREATE TABLE outbox (
    id           BIGINT IDENTITY PRIMARY KEY,
    aggregate_id BIGINT NOT NULL,
    type         VARCHAR(50) NOT NULL,
    payload      NVARCHAR(MAX) NOT NULL,
    published_at DATETIME2 NULL
);
```

Money is `DECIMAL` (or integer minor units such as paise), never floating point.

## 5. High-Level Design

```mermaid
graph LR
    C["Web / mobile client"] --> GW["API gateway"]
    GW --> CART["Cart service"]
    GW --> CO["Checkout orchestrator"]
    CO --> INV["Inventory service"]
    CO --> ORD["Order service"]
    CO --> PAY["Payment service"]
    PAY --> PSP["PSP - Stripe / Razorpay"]
    PSP -- "webhooks" --> WH["Webhook receiver"]
    WH --> PAY
    PAY --> LED[("Ledger")]
    ORD --> ODB[("Orders DB")]
    INV --> IDB[("Inventory DB")]
    ORD --> BUS["Event bus"]
    BUS --> NOTIF["Notifications"]
    BUS --> FUL["Fulfilment"]
    REC["Reconciliation job"] --> PSP
    REC --> LED
```

**Walkthrough**

1. The client calls `POST /checkout` with an idempotency key. The **checkout orchestrator** stores the key and starts the saga.
2. **Inventory** reserves stock with a TTL (e.g. 10 to 15 minutes).
3. **Order service** creates the order in `pending_payment` with price snapshots.
4. **Payment service** creates a payment intent at the PSP (passing our idempotency key) and returns a client token; the user completes card 3-D Secure or UPI approval on the PSP's hosted page or SDK.
5. The PSP sends a **webhook** (`payment.captured`). The payment service verifies the signature, records the event once, writes ledger entries, and emits `PaymentSucceeded` through the outbox.
6. The orchestrator confirms the order and **commits** the reservation (decrements `on_hand`). Fulfilment and notifications react to `OrderConfirmed`.
7. If payment fails or the reservation expires first, compensations run: release stock, cancel the order, and refund if money was captured late.

## 6. Deep Dives

### 6.1 Inventory: reserve vs decrement on payment

| Strategy | How | Pros | Cons |
| --- | --- | --- | --- |
| Decrement at add-to-cart | Stock goes down when added | Never oversell | Carts hoard stock; abandoned carts block sales |
| **Reserve at checkout, commit on payment** | `reserved += qty` with TTL; on payment `on_hand -= qty, reserved -= qty` | Fair, no oversell, abandoned checkouts free stock after TTL | Needs an expiry sweeper; stock appears "gone" briefly |
| Decrement on payment only | Check at the end | Simplest; no holds | Oversell risk: two people pay for the last unit; one gets refunded |

Reservation as an atomic conditional update:

```sql
UPDATE inventory
SET reserved = reserved + @qty
WHERE sku = @sku AND on_hand - reserved >= @qty;    -- 0 rows -> out of stock
```

A background job (or a delayed message per reservation) releases expired holds: `reserved -= qty` where `status = 'held' AND expires_at < now`.

### 6.2 Idempotency keys end to end

Retries happen everywhere: the user double-clicks, the mobile network drops the response, the gateway retries, the PSP resends webhooks. Every hop needs its own idempotency:

| Hop | Key | Mechanism |
| --- | --- | --- |
| Client -> checkout | `Idempotency-Key` header (UUID generated when the checkout page loads) | Store key + request hash + response; replay the response on repeat |
| Checkout -> PSP | Derived key, e.g. `pay_551` | PSPs such as Stripe accept an idempotency key header; others dedupe on your `receipt`/order reference (check the provider's docs) |
| PSP -> webhook | PSP event id | `INSERT ... processed_events(event_id)` with a unique key; duplicate -> 200 OK, do nothing |
| Service -> service events | Message id | Inbox table / unique constraint in consumers |

```csharp
public async Task<IResult> CheckoutAsync(CheckoutRequest req, string idemKey, Guid customerId, CancellationToken ct)
{
    var existing = await _db.IdempotencyRecords
        .SingleOrDefaultAsync(r => r.CustomerId == customerId && r.Key == idemKey, ct);
    if (existing is not null)
    {
        if (existing.RequestHash != Hash(req)) return Results.UnprocessableEntity("Key reused with a different body");
        if (existing.Status == "in_progress") return Results.Conflict("Request still processing");
        return Results.Content(existing.ResponseJson, "application/json", statusCode: existing.StatusCode);
    }

    _db.IdempotencyRecords.Add(new IdempotencyRecord(customerId, idemKey, Hash(req), "in_progress"));
    await _db.SaveChangesAsync(ct);   // unique index (CustomerId, Key) stops a concurrent duplicate

    var response = await _saga.StartAsync(req, customerId, ct);
    await _idempotency.CompleteAsync(customerId, idemKey, response, ct);
    return Results.Json(response, statusCode: 201);
}
```

### 6.3 The checkout saga with compensations

There is no distributed transaction across inventory, orders and an external PSP, so we use a **saga**: a sequence of local steps, each with a compensating action (see Distributed Transactions: Saga & Outbox).

```mermaid
sequenceDiagram
    participant O as Orchestrator
    participant I as Inventory
    participant D as Orders
    participant P as Payments
    participant S as PSP
    O->>I: Reserve stock (TTL 15 min)
    I-->>O: Reserved
    O->>D: Create order (pending_payment)
    D-->>O: Created
    O->>P: Create payment intent
    P->>S: Create intent (idempotency key)
    S-->>P: client token
    Note over S: customer approves (3-D Secure / UPI)
    S-->>P: webhook payment.captured
    P-->>O: PaymentSucceeded
    O->>D: Confirm order
    O->>I: Commit reservation
    Note over O,I: On failure: release reservation, cancel order, refund if captured
```

| Step | Action | Compensation |
| --- | --- | --- |
| 1 | Reserve stock | Release reservation |
| 2 | Create order | Cancel order |
| 3 | Charge (authorise/capture) | Void authorisation or refund |
| 4 | Confirm order + commit stock | (pivot point: after this we only move forward) |

The orchestrator persists saga state so it can resume after a crash. Tools: MassTransit sagas, NServiceBus, Temporal, Azure Durable Functions, AWS Step Functions.

**Authorise then capture:** for physical goods, authorise at checkout and capture on shipment (or immediately for digital goods). A void is cheaper and cleaner than a refund. Authorisations expire after a provider- and method-specific number of days (check current docs).

### 6.4 Webhooks, reconciliation and the exactly-once illusion

- **Never trust the browser redirect alone** ("payment success" page). The user can close the tab. The authoritative signals are the PSP **webhook** and a server-side **status query** to the PSP.
- Webhook handler: verify the signature, store the raw event, dedupe by event id, return 2xx quickly, process asynchronously. PSPs retry non-2xx responses for hours or days.
- Events can arrive **out of order** (refund before capture is recorded). Apply state transitions that only move forward and ignore stale events.
- **Polling fallback:** for payments stuck in `created`/`pending` beyond N minutes, ask the PSP for the status.
- **Daily reconciliation:** download the PSP settlement report and match each line to our payments and ledger. Mismatches (captured at PSP but order cancelled, or money missing) go to an exceptions queue for automatic fix or human review.

**Exactly-once is an illusion:** networks give you at-least-once delivery. What you build is **at-least-once delivery + idempotent processing = effectively once**. The outbox pattern guarantees that a state change and its event are committed together:

```csharp
await using var tx = await _db.Database.BeginTransactionAsync(ct);
payment.MarkCaptured(pspRef);                                   // state change
_db.Ledger.AddRange(LedgerLines.ForCapture(payment));           // money movement
_db.Outbox.Add(OutboxMessage.From(new PaymentSucceeded(payment.OrderId, payment.Id)));
await _db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);
// a relay publishes outbox rows to Service Bus / Kafka and marks them published
```

### 6.5 Flash sales, hot products and double-charge prevention

**Flash sale with 10,000 units and 2 M users:**

1. **Static and edge first:** product page and countdown served from CDN; do not hit the database for "is the sale open".
2. **Token gate / virtual waiting room:** at sale start, issue a limited number of signed purchase tokens (say 1.2x stock to allow for drop-outs). Everyone else waits in a queue page (Queue-it style, Azure Front Door/Cloudflare waiting rooms). Only token holders reach checkout.
3. **Atomic counter in Redis:** `DECR stock:PHN-128` (or a Lua script that checks and decrements) gates entry before touching SQL. When it hits zero, show "sold out" instantly.
4. **Queue the orders:** accepted requests go onto a queue; workers create reservations and orders at a rate the database can handle. The user sees "you are in, completing order".
5. **Per-user limits and bot protection:** one unit per account, rate limiting (see Design a Rate Limiter), CAPTCHA at the waiting room.
6. **Pre-split hot stock:** split 10,000 units into 10 buckets of 1,000 on different keys/shards to avoid one hot row.

**Double-charge prevention, in layers**

- Disable the pay button after click (UX only, never sufficient).
- Idempotency key per checkout attempt, reused on retry.
- One active payment intent per order; creating another returns the existing one.
- Pass an idempotency key / unique order reference to the PSP.
- Unique constraint on `psp_payment_ref` and on processed webhook ids.
- Reconciliation catches anything left: if two captures exist for one order, refund one automatically.

### 6.6 Ledger and double-entry basics

Every money movement is recorded as **balanced entries**: total debits equal total credits per transaction. Balances are derived by summing entries; entries are never updated or deleted (corrections are new reversing entries).

```text
Customer pays 64,999 for order ord_8812 (captured by PSP)
  D  psp_clearing           64,999.00
  C  customer_payments      64,999.00

PSP settles to our bank minus a 2% fee (1,299.98)
  D  bank                   63,699.02
  D  psp_fees                1,299.98
  C  psp_clearing           64,999.00

Partial refund of 1,500
  D  customer_payments       1,500.00
  C  psp_clearing            1,500.00
```

Check: in each transaction debits equal credits (63,699.02 + 1,299.98 = 64,999.00). The `psp_clearing` balance should match what the PSP says it owes you, which is exactly what reconciliation checks.

### 6.7 PCI-DSS scope reduction

PCI-DSS applies to any system that stores, processes or transmits card data. The fewer of your systems that touch card numbers, the smaller (and cheaper) the audit.

- Use the PSP's **hosted payment page**, redirect, or embedded iframe/elements so card numbers go straight from the browser to the PSP.
- Store only **tokens** (PSP customer and payment method ids) and the last 4 digits for display.
- Never log request bodies on payment pages; scrub logs.
- With hosted fields you typically qualify for a much smaller self-assessment questionnaire; confirm the exact level with your PSP and a qualified assessor.

## 7. Scaling & Bottlenecks

- **Orders DB:** normal load is small; shard by `customer_id` (or `order_id`) only at very large scale. Read replicas for order history.
- **Inventory hot rows:** bucketed stock counters, Redis gate in front, queue-based order creation during spikes.
- **PSP latency and outages:** timeouts, circuit breakers, retries with the same idempotency key, and a second PSP for failover (route by method and success rate). See Resilience Patterns.
- **Webhook bursts:** accept and enqueue immediately; process with competing consumers.
- **Reservation expiry sweeps:** index on `(status, expires_at)`; or per-reservation scheduled messages (Service Bus scheduled messages, delayed queues).
- **Cart service:** Redis or a document store (Cosmos DB, DynamoDB) keyed by user; carts are high volume and low value.
- **Observability:** track conversion funnel, payment success rate by method/bank, webhook lag, reconciliation mismatches; alert on sudden success-rate drops.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Notes |
| --- | --- | --- | --- |
| Stock handling | Reserve with TTL | Decrement on payment | Reserve for scarce items; decrement-on-payment acceptable when stock is plentiful |
| Saga style | Orchestration (central coordinator) | Choreography (events only) | Orchestration is easier to reason about for checkout |
| Charge timing | Authorise + capture later | Immediate capture | Auth/capture for physical goods; capture now for digital |
| Payment truth | Redirect result | Webhook + status query | Always webhook/status; redirect is only UX |
| Flash sale gate | Database row locks | Redis counter + tokens + queue | Never let 200 K/s reach the DB |
| Card handling | Own card form (full PCI scope) | Hosted page / elements | Hosted unless you are a PSP |
| Balances | Mutable balance column | Ledger (sum of entries) | Ledger for audit; cache balances as projections |
| Multi-PSP | Single provider | Routing across PSPs | Second PSP adds resilience and better success rates, but more reconciliation work |

## 9. How to Present This in an Interview

| Time | What to do |
| --- | --- |
| 0 to 5 min | Requirements; emphasise correctness: no oversell, no double charge, reconcilable |
| 5 to 9 min | Estimation: ~23 orders/s normal, 200 K req/s flash sale. Conclusion: correctness + spike shaping |
| 9 to 14 min | APIs with idempotency keys; webhook endpoint |
| 14 to 22 min | Architecture: cart, orchestrator, inventory, orders, payments, PSP, ledger, reconciliation |
| 22 to 38 min | Deep dives: reservation strategy, saga + compensations, webhooks + outbox, flash sale gate |
| 38 to 43 min | Ledger, PCI scope, PSP failover |
| 43 to 45 min | Trade-offs and extensions: marketplace split payments, wallets, subscriptions |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Checkout is a saga across inventory, orders and the PSP, each step with a compensation.
- Reserve stock with a TTL and commit it on successful payment.
- Idempotency keys on every hop: client, PSP call, webhook, internal events.
- Payment truth comes from webhooks and PSP status queries, never from the browser redirect.
- At-least-once delivery plus idempotent handlers plus outbox gives effectively-once behaviour.
- Shape flash-sale traffic at the edge with tokens, Redis counters and queues.
- Keep a double-entry ledger and reconcile daily against the PSP.
- Keep card data out of your systems with hosted payment pages.

**Cheat sheet**

```text
Saga       : reserve stock -> create order -> charge -> confirm + commit stock
Compensate : release stock | cancel order | void/refund payment
Reserve    : UPDATE inventory SET reserved += q WHERE on_hand - reserved >= q
Idempotency: client key -> stored response; PSP key; webhook event id unique; consumer inbox
Webhooks   : verify signature, store, dedupe, 2xx fast, process async, forward-only states
Outbox     : state + ledger + event in one local transaction; relay publishes
Flash sale : CDN page -> waiting room -> signed tokens -> Redis DECR gate -> queue -> workers
Double pay : one intent per order, idempotency keys, unique psp ref, reconciliation auto-refund
Ledger     : append-only, debits = credits, balances derived
PCI        : hosted page / elements, tokens only, no card data in logs
Money      : DECIMAL or integer minor units, never float
```

**Checklist**

- [ ] I can compare reserve-with-TTL vs decrement-on-payment.
- [ ] I can draw the checkout saga and name each compensation.
- [ ] I can explain idempotency keys at every hop, including webhooks.
- [ ] I can explain why the redirect result is not proof of payment.
- [ ] I can implement the outbox pattern and explain "effectively once".
- [ ] I can design a flash sale that never sends 200 K req/s to the database.
- [ ] I can write balanced ledger entries for a payment, settlement and refund.
- [ ] I can explain how hosted payment pages reduce PCI-DSS scope.

**Interview questions (short answers)**

1. **The user clicks Pay twice. What happens?** Both requests carry the same idempotency key; the second returns the first response; one payment intent exists.
2. **Payment succeeded at the PSP but our server crashed before recording it. Now what?** The webhook (retried by the PSP) or the status-polling job records it; reconciliation is the final safety net.
3. **Payment captured after the reservation expired and the stock was sold. Now what?** Compensate: refund automatically (or backorder if allowed) and notify the customer.
4. **Why not a two-phase commit across services?** The PSP cannot join it, it blocks on failure, and it couples availability; a saga with compensations fits.
5. **Orchestration or choreography for checkout?** Orchestration: the flow is linear, needs timeouts and is easier to observe and debug.
6. **How do you handle duplicate webhooks?** Unique constraint on the PSP event id; a duplicate is acknowledged and ignored.
7. **How do you handle out-of-order webhooks?** Forward-only state machine; ignore events that would move state backwards; fetch status from the PSP when unsure.
8. **How do you avoid a hot inventory row in a flash sale?** Redis atomic counter gate, bucketed stock rows, and a queue to serialise order creation.
9. **What does reconciliation compare?** PSP settlement reports against our payments and ledger; mismatches go to an exceptions queue.
10. **Why a ledger instead of a balance column?** Append-only entries give a full audit trail, make errors traceable and corrections explicit.
11. **What is PCI scope reduction?** Card data goes directly to the PSP via hosted fields; we only store tokens, so far fewer systems are audited.
12. **How do you fail over between PSPs?** Route by method and health; idempotency per PSP; reconciliation per PSP; never retry the same intent on a different PSP without checking the first one's status.
13. **How do you store money?** Decimal with fixed scale or integer minor units, plus currency code; never floats.
