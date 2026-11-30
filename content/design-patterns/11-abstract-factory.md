# Abstract Factory

A creational pattern for creating **families of related objects** that must be used together, without naming their concrete classes. This page covers the intent, a payment-provider family (gateway, refund processor, webhook validator), a document-export family (PDF vs Excel header, table and footer), how it differs from Factory Method, registering families in DI, and `DbProviderFactory` in .NET.

## 1. Intent

**Provide an interface for creating families of related or dependent objects without specifying their concrete classes.** The client asks one factory for every part it needs, and the factory guarantees all parts belong to the same family.

**Analogy:** a furniture showroom sells matching sets: Modern, Victorian, Scandinavian. You pick a style once, and the chair, sofa and table all come from that collection. You never end up with a Victorian chair next to a Modern table, because you never pick pieces individually.

The key word is **family**. If the objects don't need to match each other, you probably want Factory Method instead.

## 2. The Problem

The payments module supports two providers. Each provider needs three cooperating objects: a gateway to take payments, a refund processor, and a webhook signature validator. Today the code picks each piece separately:

```csharp
public class PaymentService(IConfiguration config)
{
    public async Task<string> ChargeAsync(decimal amount)
    {
        var provider = config["Payments:Provider"];
        if (provider == "razorpay")
            return await new RazorPayGateway("rzp-key").ChargeAsync(amount);
        else
            return await new StripeGateway("sk-key").ChargeAsync(amount);
    }

    public async Task RefundAsync(string paymentId, decimal amount)
    {
        var provider = config["Payments:Provider"];
        if (provider == "razorpay")
            await new StripeRefundProcessor("sk-key").RefundAsync(paymentId, amount);   // BUG: wrong family
        else
            await new StripeRefundProcessor("sk-key").RefundAsync(paymentId, amount);
    }

    public bool IsWebhookValid(string body, string signature)
    {
        var provider = config["Payments:Provider"];
        return provider == "razorpay"
            ? new RazorPayWebhookValidator("whsec").IsValid(body, signature)
            : new StripeWebhookValidator("whsec").IsValid(body, signature);
    }
}
```

**Pain:** the provider decision is repeated in every method, a copy-paste slip mixes families (a Razorpay payment refunded through Stripe), adding a third provider means editing every branch, and the service is coupled to six concrete classes.

## 3. Structure

```mermaid
classDiagram
    class IPaymentProviderFactory {
        <<interface>>
        +CreateGateway() IPaymentGateway
        +CreateRefundProcessor() IRefundProcessor
        +CreateWebhookValidator() IWebhookValidator
    }
    class RazorPayFactory
    class StripeFactory
    IPaymentProviderFactory <|.. RazorPayFactory
    IPaymentProviderFactory <|.. StripeFactory

    class IPaymentGateway { <<interface>> }
    class IRefundProcessor { <<interface>> }
    class IWebhookValidator { <<interface>> }
    IPaymentGateway <|.. RazorPayGateway
    IPaymentGateway <|.. StripeGateway
    IRefundProcessor <|.. RazorPayRefundProcessor
    IRefundProcessor <|.. StripeRefundProcessor
    IWebhookValidator <|.. RazorPayWebhookValidator
    IWebhookValidator <|.. StripeWebhookValidator

    RazorPayFactory ..> RazorPayGateway : creates
    RazorPayFactory ..> RazorPayRefundProcessor : creates
    RazorPayFactory ..> RazorPayWebhookValidator : creates
    StripeFactory ..> StripeGateway : creates
    PaymentService --> IPaymentProviderFactory
```

| Participant | Role | In our example |
| --- | --- | --- |
| Abstract Factory | Declares one creation method per product kind | `IPaymentProviderFactory` |
| Concrete Factory | Creates all products of one family | `RazorPayFactory`, `StripeFactory` |
| Abstract Products | Interfaces for each product kind | `IPaymentGateway`, `IRefundProcessor`, `IWebhookValidator` |
| Concrete Products | Family-specific implementations | `RazorPayGateway`, `StripeRefundProcessor`, ... |
| Client | Uses only the abstract factory and abstract products | `PaymentService` |

## 4. Implementation

```csharp
namespace Payments;

// Abstract products
public interface IPaymentGateway
{
    Task<string> ChargeAsync(decimal amountInr, string orderId);
}
public interface IRefundProcessor
{
    Task<string> RefundAsync(string paymentId, decimal amountInr);
}
public interface IWebhookValidator
{
    bool IsValid(string payload, string signature);
}

// Abstract factory
public interface IPaymentProviderFactory
{
    string Name { get; }
    IPaymentGateway CreateGateway();
    IRefundProcessor CreateRefundProcessor();
    IWebhookValidator CreateWebhookValidator();
}

// ---- Razorpay-like family ----
public sealed class RazorPayGateway : IPaymentGateway
{
    public Task<string> ChargeAsync(decimal amount, string orderId)
    { Console.WriteLine($"[RazorPay] charge INR {amount:N2} for {orderId}"); return Task.FromResult("pay_RZ123"); }
}
public sealed class RazorPayRefundProcessor : IRefundProcessor
{
    public Task<string> RefundAsync(string paymentId, decimal amount)
    { Console.WriteLine($"[RazorPay] refund INR {amount:N2} on {paymentId}"); return Task.FromResult("rfnd_RZ9"); }
}
public sealed class RazorPayWebhookValidator(string secret) : IWebhookValidator
{
    public bool IsValid(string payload, string signature) =>
        signature == HmacHex(secret, payload);                     // X-Razorpay-Signature style
    internal static string HmacHex(string key, string body) =>
        Convert.ToHexStringLower(System.Security.Cryptography.HMACSHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(key), System.Text.Encoding.UTF8.GetBytes(body)));   // ToHexStringLower: .NET 9+
}

public sealed class RazorPayFactory(string webhookSecret) : IPaymentProviderFactory
{
    public string Name => "RazorPay";
    public IPaymentGateway CreateGateway() => new RazorPayGateway();
    public IRefundProcessor CreateRefundProcessor() => new RazorPayRefundProcessor();
    public IWebhookValidator CreateWebhookValidator() => new RazorPayWebhookValidator(webhookSecret);
}

// ---- Stripe-like family ----
public sealed class StripeGateway : IPaymentGateway
{
    public Task<string> ChargeAsync(decimal amount, string orderId)
    { Console.WriteLine($"[Stripe] create PaymentIntent INR {amount:N2} for {orderId}"); return Task.FromResult("pi_ST456"); }
}
public sealed class StripeRefundProcessor : IRefundProcessor
{
    public Task<string> RefundAsync(string paymentId, decimal amount)
    { Console.WriteLine($"[Stripe] refund INR {amount:N2} on {paymentId}"); return Task.FromResult("re_ST7"); }
}
public sealed class StripeWebhookValidator(string secret) : IWebhookValidator
{
    public bool IsValid(string payload, string signature) =>
        signature.StartsWith("t=") && signature.Contains(RazorPayWebhookValidator.HmacHex(secret, payload));   // simplified
}

public sealed class StripeFactory(string webhookSecret) : IPaymentProviderFactory
{
    public string Name => "Stripe";
    public IPaymentGateway CreateGateway() => new StripeGateway();
    public IRefundProcessor CreateRefundProcessor() => new StripeRefundProcessor();
    public IWebhookValidator CreateWebhookValidator() => new StripeWebhookValidator(webhookSecret);
}

// ---- Client: knows only abstractions ----
public sealed class PaymentService(IPaymentProviderFactory factory)
{
    private readonly IPaymentGateway _gateway = factory.CreateGateway();
    private readonly IRefundProcessor _refunds = factory.CreateRefundProcessor();

    public async Task SettleClaimAsync(int claimId, decimal approved, decimal overpaid)
    {
        var paymentId = await _gateway.ChargeAsync(approved, $"CLM-{claimId}");
        if (overpaid > 0) await _refunds.RefundAsync(paymentId, overpaid);   // same family guaranteed
    }
}

// Program.cs
IPaymentProviderFactory[] providers = [new RazorPayFactory("whsec_rz"), new StripeFactory("whsec_st")];
foreach (var f in providers)
{
    Console.WriteLine($"--- {f.Name} ---");
    await new PaymentService(f).SettleClaimAsync(1001, 40_000, 1_500);
}
// --- RazorPay ---
// [RazorPay] charge INR 40,000.00 for CLM-1001
// [RazorPay] refund INR 1,500.00 on pay_RZ123
// --- Stripe ---
// [Stripe] create PaymentIntent INR 40,000.00 for CLM-1001
// [Stripe] refund INR 1,500.00 on pi_ST456
```

`PaymentService` cannot mix families because it never chooses individual products. Switching provider is one decision at the composition root.

## 5. Real-World Example: Document Export Families (PDF vs Excel)

The claims team exports a "Hospital Settlement Report". Each format needs a header, a table and a footer, and the three parts must share a format (a PDF header cannot write into an Excel workbook). The families also share a document context, which is why they are created together.

```csharp
namespace Reports;

public record SettlementRow(int ClaimId, string Patient, decimal Claimed, decimal Approved);

// Abstract products
public interface IReportHeader { void Write(string title, DateOnly date); }
public interface IReportTable  { void Write(IReadOnlyList<SettlementRow> rows); }
public interface IReportFooter { void Write(decimal total); }

// Abstract factory: also owns the shared document the parts write into
public interface IReportFactory
{
    string Format { get; }
    string ContentType { get; }
    IReportHeader CreateHeader();
    IReportTable CreateTable();
    IReportFooter CreateFooter();
    byte[] Complete();
}

// ---- PDF family (all parts share one PdfDocument stand-in) ----
public sealed class PdfReportFactory : IReportFactory
{
    private readonly System.Text.StringBuilder _doc = new();
    public string Format => "pdf";
    public string ContentType => "application/pdf";
    public IReportHeader CreateHeader() => new PdfHeader(_doc);
    public IReportTable CreateTable() => new PdfTable(_doc);
    public IReportFooter CreateFooter() => new PdfFooter(_doc);
    public byte[] Complete() => System.Text.Encoding.UTF8.GetBytes(_doc.ToString());

    private sealed class PdfHeader(System.Text.StringBuilder d) : IReportHeader
    { public void Write(string t, DateOnly date) => d.AppendLine($"[PDF H1, logo] {t} - {date:dd MMM yyyy}"); }
    private sealed class PdfTable(System.Text.StringBuilder d) : IReportTable
    {
        public void Write(IReadOnlyList<SettlementRow> rows)
        {
            foreach (var r in rows) d.AppendLine($"[PDF row] {r.ClaimId} | {r.Patient,-12} | {r.Approved,10:N0}");
        }
    }
    private sealed class PdfFooter(System.Text.StringBuilder d) : IReportFooter
    { public void Write(decimal total) => d.AppendLine($"[PDF footer] Total approved: {total:N0} | Page 1 of 1"); }
}

// ---- Excel family (all parts share one worksheet stand-in) ----
public sealed class ExcelReportFactory : IReportFactory
{
    private readonly List<string[]> _sheet = [];
    public string Format => "xlsx";
    public string ContentType => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    public IReportHeader CreateHeader() => new XlHeader(_sheet);
    public IReportTable CreateTable() => new XlTable(_sheet);
    public IReportFooter CreateFooter() => new XlFooter(_sheet);
    public byte[] Complete() =>
        System.Text.Encoding.UTF8.GetBytes(string.Join("\n", _sheet.Select(r => string.Join("\t", r))));

    private sealed class XlHeader(List<string[]> s) : IReportHeader
    { public void Write(string t, DateOnly d) { s.Add([t, d.ToString("yyyy-MM-dd")]); s.Add(["ClaimId", "Patient", "Claimed", "Approved"]); } }
    private sealed class XlTable(List<string[]> s) : IReportTable
    {
        public void Write(IReadOnlyList<SettlementRow> rows) =>
            s.AddRange(rows.Select(r => new[] { r.ClaimId.ToString(), r.Patient, r.Claimed.ToString(), r.Approved.ToString() }));
    }
    private sealed class XlFooter(List<string[]> s) : IReportFooter
    { public void Write(decimal total) => s.Add(["", "", "TOTAL", $"=SUM(D3:D{s.Count})"]); }   // a formula, not a number
}

// ---- Client ----
public sealed class SettlementReportService(IClaimRepository repo)
{
    public async Task<(byte[] Bytes, string ContentType)> BuildAsync(IReportFactory factory, string hospital)
    {
        var rows = await repo.GetSettlementRowsAsync(hospital);
        factory.CreateHeader().Write($"{hospital} settlement", DateOnly.FromDateTime(DateTime.Today));
        factory.CreateTable().Write(rows);
        factory.CreateFooter().Write(rows.Sum(r => r.Approved));
        return (factory.Complete(), factory.ContentType);
    }
}
// PDF output:
// [PDF H1, logo] City Care settlement - 30 Nov 2026
// [PDF row] 1001 | Ravi Kumar   |     40,000
// [PDF row] 1002 | Anita Desai  |     18,500
// [PDF footer] Total approved: 58,500 | Page 1 of 1
```

Because these factories hold per-document state, they must be **transient** (new per report). That leads to registering families in DI.

## 6. Registering Families in DI (and Variations)

### 6.1 One family per deployment

If an environment always uses one provider, register only that concrete factory:

```csharp
var provider = builder.Configuration["Payments:Provider"];   // "razorpay" | "stripe"
var secret = builder.Configuration["Payments:WebhookSecret"]!;
builder.Services.AddSingleton<IPaymentProviderFactory>(provider switch
{
    "razorpay" => new RazorPayFactory(secret),
    "stripe"   => new StripeFactory(secret),
    _ => throw new InvalidOperationException($"Unknown payment provider '{provider}'")   // fail fast at startup
});
builder.Services.AddScoped<PaymentService>();
```

### 6.2 Many families at runtime with keyed services (.NET 8+)

Different customers or payment methods use different providers in the same process:

```csharp
builder.Services.AddKeyedSingleton<IPaymentProviderFactory>("razorpay",
    (sp, _) => new RazorPayFactory(sp.GetRequiredService<IConfiguration>()["RazorPay:WebhookSecret"]!));
builder.Services.AddKeyedSingleton<IPaymentProviderFactory>("stripe",
    (sp, _) => new StripeFactory(sp.GetRequiredService<IConfiguration>()["Stripe:WebhookSecret"]!));

// Webhook endpoint per provider: the validator always matches the provider
app.MapPost("/webhooks/{provider}", async (string provider, HttpRequest req, IServiceProvider sp) =>
{
    var factory = sp.GetKeyedService<IPaymentProviderFactory>(provider);
    if (factory is null) return Results.NotFound();
    var body = await new StreamReader(req.Body).ReadToEndAsync();
    var sig = req.Headers["X-Signature"].ToString();
    return factory.CreateWebhookValidator().IsValid(body, sig) ? Results.Ok() : Results.Unauthorized();
});

// Fixed family injected directly
public sealed class StripeReconciliationJob([FromKeyedServices("stripe")] IPaymentProviderFactory stripe) { }

// Report factories hold state, so transient
builder.Services.AddKeyedTransient<IReportFactory, PdfReportFactory>("pdf");
builder.Services.AddKeyedTransient<IReportFactory, ExcelReportFactory>("xlsx");
```

### 6.3 Family products resolved from DI

When products have their own dependencies (`IHttpClientFactory`, `ILogger<T>`, options), let the concrete factory resolve them instead of `new`:

```csharp
public sealed class RazorPayFactory(IServiceProvider sp) : IPaymentProviderFactory
{
    public string Name => "RazorPay";
    public IPaymentGateway CreateGateway() => ActivatorUtilities.CreateInstance<RazorPayGateway>(sp);
    public IRefundProcessor CreateRefundProcessor() => ActivatorUtilities.CreateInstance<RazorPayRefundProcessor>(sp);
    public IWebhookValidator CreateWebhookValidator() =>
        ActivatorUtilities.CreateInstance<RazorPayWebhookValidator>(sp,
            sp.GetRequiredService<IOptions<RazorPayOptions>>().Value.WebhookSecret);
}
```

### 6.4 Other variations

- **Family as a record of delegates** (lightweight, functional):

```csharp
public sealed record PaymentFamily(
    Func<IPaymentGateway> Gateway, Func<IRefundProcessor> Refunds, Func<IWebhookValidator> Webhooks);

var razor = new PaymentFamily(() => new RazorPayGateway(), () => new RazorPayRefundProcessor(),
                              () => new RazorPayWebhookValidator("whsec"));
```

- **Abstract base class factory** with shared defaults (a family overrides only what differs).
- **Generic abstract factory:** `IFactory<TFamily>` keyed by marker types, used rarely.
- **Factory per tenant:** resolve a family from the current tenant's settings in a scoped service.

## 7. Where .NET Uses It

| API | Family it creates |
| --- | --- |
| `DbProviderFactory` (`SqlClientFactory.Instance`, `NpgsqlFactory.Instance`, `SqliteFactory.Instance`) | `CreateConnection()`, `CreateCommand()`, `CreateParameter()`, `CreateDataAdapter()`, `CreateConnectionStringBuilder()`: all for one database provider |
| `System.Security.Cryptography` (`Aes.Create()`, `RSA.Create()`) | Platform-specific algorithm implementations (factory-method style) |
| WPF / WinForms themes and `IComponent` designers | UI element families per theme |
| ASP.NET Core `IHtmlGenerator`, Razor providers | Related tag/HTML producers |
| EF Core database providers (`UseSqlServer`, `UseNpgsql`) | Each provider registers a family of services: SQL generator, type mapper, migrations SQL generator, query translators |

```csharp
// DbProviderFactory: one family, provider-agnostic code
DbProviderFactories.RegisterFactory("Microsoft.Data.SqlClient", SqlClientFactory.Instance);
DbProviderFactory factory = DbProviderFactories.GetFactory("Microsoft.Data.SqlClient");

await using DbConnection conn = factory.CreateConnection()!;
conn.ConnectionString = "Server=.;Database=Claims;Trusted_Connection=True;TrustServerCertificate=True";
await conn.OpenAsync();

await using DbCommand cmd = factory.CreateCommand()!;
cmd.Connection = conn;
cmd.CommandText = "SELECT ApprovedAmount FROM Claims WHERE ClaimId = @id";

DbParameter p = factory.CreateParameter()!;
p.ParameterName = "@id";
p.Value = 1001;
cmd.Parameters.Add(p);

Console.WriteLine(await cmd.ExecuteScalarAsync());   // 40000.00
// Swap to Npgsql: change the factory; SqlConnection/SqlCommand/SqlParameter are never mixed with Npgsql types.
```

## 8. When to Use and When Not To

**Use when**

- Several objects must be used **together** and must be consistent (provider SDK pieces, a UI theme, a document format, a database provider).
- You want to switch an entire family by configuration, tenant or environment.
- You want to hide concrete product classes from client code and from other assemblies.
- Testing: a `FakePaymentProviderFactory` swaps in an entire consistent fake family.

**Avoid when**

- There is only one product kind: use Factory Method or plain DI.
- There is only one family and no realistic second one (YAGNI).
- Products don't depend on each other; registering each interface separately in DI is simpler.

**Pitfalls**

- **Adding a new product kind is expensive:** a new `CreateFraudChecker()` method must be implemented by every concrete factory. Abstract Factory makes new *families* easy and new *product kinds* hard.
- **Lowest-common-denominator interfaces:** provider-specific features (Stripe's payment intents, Razorpay's UPI collect) don't fit the shared interface; consider optional capability interfaces (`if (gateway is IUpiCapable upi)`).
- **Stateful factories registered as singletons** (like the report factories above) leak data between requests. Make them transient or create state in `Complete()`.
- **Factories that just wrap DI** with no family constraint add a layer for nothing.
- **Leaky products:** returning `SqlConnection` instead of `DbConnection` defeats the pattern.

## 9. Related Patterns

| | Factory Method | Abstract Factory |
| --- | --- | --- |
| Creates | One product | A family of related products |
| Mechanism | Inheritance: subclass overrides a method | Composition: client holds a factory object |
| Number of creation methods | One | Several (one per product kind) |
| Main guarantee | Client decoupled from one concrete class | Products are consistent with each other |
| Adding a variant | New creator subclass / new case | New concrete factory (easy) |
| Adding a product kind | N/A | Change every factory (hard) |
| .NET example | `ILoggerProvider.CreateLogger` | `DbProviderFactory` |

**Other relationships**

- Abstract Factories are usually **implemented with Factory Methods** (each `CreateX()` is one).
- Concrete factories are often **Singletons** (`SqlClientFactory.Instance`).
- **Builder** focuses on constructing one complex object step by step; Abstract Factory returns products immediately. The report example could combine them: a builder that uses an `IReportFactory`.
- **Bridge:** an abstract factory can create and configure a particular bridge implementation.
- **Prototype:** a factory can be configured with prototypes and clone them instead of subclassing.
- **Strategy:** each family can be seen as a strategy for "how to talk to provider X"; the factory supplies matching strategies.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Abstract Factory creates families of related objects that must be used together.
- The client depends only on the abstract factory and abstract product interfaces.
- Switching family is a single decision at the composition root.
- New families are easy to add; new product kinds force changes to every factory.
- Each `CreateX()` is a Factory Method; Abstract Factory composes several of them.
- In ASP.NET Core register one family by config, or many families with keyed services (.NET 8+).
- Stateful factories (sharing a document or connection) must be transient or scoped.
- .NET's `DbProviderFactory` is the textbook example; EF Core providers apply the same idea.

**Cheat sheet**

```csharp
public interface IPaymentProviderFactory
{
    IPaymentGateway CreateGateway();
    IRefundProcessor CreateRefundProcessor();
    IWebhookValidator CreateWebhookValidator();
}
public sealed class RazorPayFactory : IPaymentProviderFactory
{
    public IPaymentGateway CreateGateway() => new RazorPayGateway();
    public IRefundProcessor CreateRefundProcessor() => new RazorPayRefundProcessor();
    public IWebhookValidator CreateWebhookValidator() => new RazorPayWebhookValidator("whsec");
}
public sealed class PaymentService(IPaymentProviderFactory f)
{
    private readonly IPaymentGateway _g = f.CreateGateway();
    private readonly IRefundProcessor _r = f.CreateRefundProcessor();
}

// DI: one family
services.AddSingleton<IPaymentProviderFactory, RazorPayFactory>();
// DI: many families (.NET 8+)
services.AddKeyedSingleton<IPaymentProviderFactory, StripeFactory>("stripe");
public sealed class Job([FromKeyedServices("stripe")] IPaymentProviderFactory f) { }

// .NET
DbProviderFactory db = SqlClientFactory.Instance;
using var conn = db.CreateConnection(); using var cmd = db.CreateCommand(); var p = db.CreateParameter();
```

**Checklist**

- [ ] Define "family of related products" with two examples
- [ ] Draw abstract factory, concrete factories, abstract and concrete products
- [ ] Implement the payment-provider family and show families cannot mix
- [ ] Explain why adding a new product kind is costly
- [ ] Register a family by configuration and several families with keyed services
- [ ] Decide singleton vs transient for a factory that holds state
- [ ] Write provider-agnostic ADO.NET code with `DbProviderFactory`
- [ ] Compare Abstract Factory with Factory Method in a table

**Interview questions (short answers)**

1. **What is the Abstract Factory pattern?** An interface for creating families of related objects without specifying their concrete classes, so the products are always consistent.
2. **Abstract Factory vs Factory Method?** Factory Method creates one product via an overridable method (inheritance); Abstract Factory is an object with several creation methods for a family (composition).
3. **What problem does it solve?** Mixing incompatible implementations and scattering provider/platform decisions across the code.
4. **What is easy and what is hard to extend?** Adding a new family is easy (new concrete factory); adding a new product kind is hard (every factory changes).
5. **Give a .NET example.** `DbProviderFactory`, which creates matching connection, command and parameter objects for one database provider.
6. **How do you choose a family at runtime in ASP.NET Core?** Register families with keyed services and resolve by key (`GetRequiredKeyedService`, `[FromKeyedServices]`), or pick one at startup from configuration.
7. **Should concrete factories be singletons?** If stateless, yes; if they hold per-operation state (a document being built), make them transient.
8. **How does it help testing?** Inject a fake factory that returns a whole consistent set of fakes.
9. **How do you handle provider-specific features?** Optional capability interfaces checked with pattern matching, or a provider-specific extension outside the common abstraction.
10. **How is Abstract Factory usually implemented?** With one factory method per product kind, often in a singleton concrete factory.
11. **Abstract Factory vs Builder?** Abstract Factory returns several related products immediately; Builder assembles one complex product step by step.
12. **When would you not use it?** One product kind, one family, or independent products that DI can register individually.
