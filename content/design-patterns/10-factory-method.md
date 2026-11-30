# Factory Method

A creational pattern that moves the decision of *which concrete class to create* out of the code that uses the object. This page covers the classic GoF Factory Method, the simple factory and static factory methods, DI-friendly factories (`Func<T>`, `IServiceProvider`, keyed services in .NET 8+) and where .NET uses factories.

## 1. Intent

**Define an interface for creating an object, but let subclasses decide which class to instantiate.** Factory Method lets a class defer instantiation to subclasses. More loosely, any "factory" puts object creation behind a method so callers depend on an abstraction (`INotificationSender`) instead of `new EmailSender()`.

**Analogy:** you order "a cab" in an app. You don't build the car or pick the driver; the app's dispatch decides whether it is a hatchback, sedan or auto based on your request and availability. You only know you get "a ride" that can take you from A to B.

## 2. The Problem

Claim status updates must go to patients by email, SMS or WhatsApp depending on their preference. Creation logic is copied into every place that notifies:

```csharp
public class ClaimStatusNotifier
{
    public void NotifyApproved(Claim claim, string channel)
    {
        if (channel == "email")
        {
            var sender = new EmailSender("smtp.company.local", 587);
            sender.Send(claim.PatientEmail, $"Claim {claim.ClaimId} approved");
        }
        else if (channel == "sms")
        {
            var sender = new SmsSender(apiKey: "sms-key", senderId: "CLAIMS");
            sender.Send(claim.PatientPhone, $"Claim {claim.ClaimId} approved");
        }
        else if (channel == "whatsapp")
        {
            var sender = new WhatsAppSender(businessId: "wa-123");
            sender.Send(claim.PatientPhone, $"Claim {claim.ClaimId} approved");
        }
        else throw new NotSupportedException(channel);
    }

    public void NotifyRejected(Claim claim, string channel)
    {
        // ...the same if/else chain again
    }
}
// SettlementNotifier, ReminderJob, OtpService... all repeat the chain.
// Adding "push" means editing every one of them (violates Open/Closed).
```

**Pain:** duplicated `if/else` or `switch` chains, business code coupled to concrete classes and their constructor arguments, and every new channel touches many files.

## 3. Structure

The classic GoF form: a **creator** with an abstract factory method, and **concrete creators** that override it.

```mermaid
classDiagram
    class INotificationSender {
        <<interface>>
        +SendAsync(to, message) Task
    }
    class EmailSender
    class SmsSender
    class WhatsAppSender
    INotificationSender <|.. EmailSender
    INotificationSender <|.. SmsSender
    INotificationSender <|.. WhatsAppSender

    class NotificationDispatcher {
        <<abstract>>
        #CreateSender() INotificationSender
        +NotifyAsync(to, message) Task
    }
    class EmailDispatcher { #CreateSender() }
    class SmsDispatcher { #CreateSender() }
    class WhatsAppDispatcher { #CreateSender() }
    NotificationDispatcher <|-- EmailDispatcher
    NotificationDispatcher <|-- SmsDispatcher
    NotificationDispatcher <|-- WhatsAppDispatcher
    NotificationDispatcher ..> INotificationSender : uses
    EmailDispatcher ..> EmailSender : creates
```

| Participant | Role | In our example |
| --- | --- | --- |
| Product | Interface of objects the factory creates | `INotificationSender` |
| Concrete Product | Actual implementations | `EmailSender`, `SmsSender`, `WhatsAppSender` |
| Creator | Declares the factory method; contains logic that uses the product | `NotificationDispatcher` (`CreateSender()`, `NotifyAsync()`) |
| Concrete Creator | Overrides the factory method to return a specific product | `EmailDispatcher`, `SmsDispatcher`, `WhatsAppDispatcher` |

## 4. Implementation

### 4.1 Classic Factory Method (subclass decides)

```csharp
namespace Notifications;

public interface INotificationSender
{
    string Channel { get; }
    Task SendAsync(string to, string message);
}

public sealed class EmailSender : INotificationSender
{
    public string Channel => "email";
    public Task SendAsync(string to, string message)
    { Console.WriteLine($"[EMAIL] {to}: {message}"); return Task.CompletedTask; }
}

public sealed class SmsSender : INotificationSender
{
    public string Channel => "sms";
    public Task SendAsync(string to, string message)
    { Console.WriteLine($"[SMS] {to}: {message[..Math.Min(message.Length, 160)]}"); return Task.CompletedTask; }
}

public sealed class WhatsAppSender : INotificationSender
{
    public string Channel => "whatsapp";
    public Task SendAsync(string to, string message)
    { Console.WriteLine($"[WHATSAPP] {to}: {message}"); return Task.CompletedTask; }
}

// Creator: shared workflow, creation deferred to subclasses
public abstract class NotificationDispatcher
{
    protected abstract INotificationSender CreateSender();       // the factory method

    public async Task NotifyAsync(string to, string message)
    {
        var sender = CreateSender();
        Console.WriteLine($"Dispatching via {sender.Channel}");
        await sender.SendAsync(to, message);
    }
}

public sealed class EmailDispatcher : NotificationDispatcher
{
    protected override INotificationSender CreateSender() => new EmailSender();
}
public sealed class SmsDispatcher : NotificationDispatcher
{
    protected override INotificationSender CreateSender() => new SmsSender();
}
public sealed class WhatsAppDispatcher : NotificationDispatcher
{
    protected override INotificationSender CreateSender() => new WhatsAppSender();
}

// Program.cs
NotificationDispatcher[] dispatchers = [new EmailDispatcher(), new SmsDispatcher()];
foreach (var d in dispatchers)
    await d.NotifyAsync("Ravi Kumar", "Claim 1001 approved: 40,000 of 45,000");
// Dispatching via email
// [EMAIL] Ravi Kumar: Claim 1001 approved: 40,000 of 45,000
// Dispatching via sms
// [SMS] Ravi Kumar: Claim 1001 approved: 40,000 of 45,000
```

The creator's `NotifyAsync` never mentions a concrete sender. That is the essence: the *workflow* is fixed in the base class, the *product* varies by subclass (Factory Method is a specialisation of Template Method).

### 4.2 Simple Factory (parameterised, most common in practice)

Not a GoF pattern, but what most people mean by "factory": one class with one method that picks the product from a parameter.

```csharp
public enum Channel { Email, Sms, WhatsApp }

public static class NotificationSenderFactory
{
    public static INotificationSender Create(Channel channel) => channel switch
    {
        Channel.Email    => new EmailSender(),
        Channel.Sms      => new SmsSender(),
        Channel.WhatsApp => new WhatsAppSender(),
        _ => throw new ArgumentOutOfRangeException(nameof(channel), channel, "Unknown channel")
    };
}

var sender = NotificationSenderFactory.Create(Channel.WhatsApp);
await sender.SendAsync("+91-98xxxxxx10", "Claim 1001 approved");
// [WHATSAPP] +91-98xxxxxx10: Claim 1001 approved
```

The `switch` still exists, but in **one** place. Adding a channel edits only the factory.

### 4.3 Static factory methods (named constructors)

A static method on the type itself that returns an instance. Gives creation a meaningful name, can validate, cache or return a subtype.

```csharp
public sealed record Money
{
    public decimal Amount { get; }
    public string Currency { get; }
    private Money(decimal amount, string currency) => (Amount, Currency) = (amount, currency);

    public static Money Inr(decimal amount) => new(amount, "INR");
    public static Money Zero { get; } = new(0, "INR");                       // cached instance
    public static Money FromPaise(long paise) => new(paise / 100m, "INR");
    public static bool TryParse(string s, out Money? money)                  // .NET Try pattern
    {
        money = decimal.TryParse(s, out var d) && d >= 0 ? Inr(d) : null;
        return money is not null;
    }
}

var approved = Money.Inr(40_000);
var refund = Money.FromPaise(250_050);    // 2,500.50 INR
```

| | Simple factory | Factory Method (GoF) | Static factory method |
| --- | --- | --- | --- |
| Where creation lives | Separate factory class | Overridable method in a creator class | Static method on the product type |
| How the type is chosen | Parameter + `switch` | Subclass overrides the method | Method name / arguments |
| Extensibility | Edit the factory | Add a new creator subclass | Edit the type |
| Typical use | Pick an implementation by key | Frameworks with hook methods | Named constructors, caching, validation |
| .NET examples | `DbProviderFactories.GetFactory("...")` | `ILoggerProvider.CreateLogger` | `TimeSpan.FromMinutes`, `Guid.NewGuid`, `Task.FromResult` |

## 5. Real-World Example: Claim Document Parsers by File Type, with DI

Hospitals upload claim documents as PDF, Excel or CSV. Each needs a different parser, and parsers have their own dependencies (logger, options, OCR client).

```csharp
public record ClaimLine(string Description, decimal Amount);

public interface IClaimDocumentParser
{
    Task<IReadOnlyList<ClaimLine>> ParseAsync(Stream content, CancellationToken ct = default);
}

public sealed class PdfClaimParser(IOcrClient ocr, ILogger<PdfClaimParser> log) : IClaimDocumentParser
{
    public async Task<IReadOnlyList<ClaimLine>> ParseAsync(Stream s, CancellationToken ct = default)
    {
        var text = await ocr.ReadTextAsync(s, ct);
        log.LogInformation("OCR read {Chars} chars", text.Length);
        return [new("Room charges", 18_000), new("Surgery", 27_000)];
    }
}
public sealed class ExcelClaimParser : IClaimDocumentParser
{
    public Task<IReadOnlyList<ClaimLine>> ParseAsync(Stream s, CancellationToken ct = default) =>
        Task.FromResult<IReadOnlyList<ClaimLine>>([new("Pharmacy", 4_500)]);
}
public sealed class CsvClaimParser : IClaimDocumentParser
{
    public async Task<IReadOnlyList<ClaimLine>> ParseAsync(Stream s, CancellationToken ct = default)
    {
        using var reader = new StreamReader(s);
        var lines = new List<ClaimLine>();
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            var parts = line.Split(',');
            lines.Add(new(parts[0], decimal.Parse(parts[1])));
        }
        return lines;
    }
}
```

### Option A: keyed services (.NET 8+), preferred

```csharp
// Program.cs
builder.Services.AddKeyedScoped<IClaimDocumentParser, PdfClaimParser>(".pdf");
builder.Services.AddKeyedScoped<IClaimDocumentParser, ExcelClaimParser>(".xlsx");
builder.Services.AddKeyedScoped<IClaimDocumentParser, CsvClaimParser>(".csv");
builder.Services.AddScoped<IClaimDocumentParserFactory, ClaimDocumentParserFactory>();

public interface IClaimDocumentParserFactory
{
    IClaimDocumentParser For(string fileName);
}

public sealed class ClaimDocumentParserFactory(IServiceProvider sp) : IClaimDocumentParserFactory
{
    public IClaimDocumentParser For(string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        return sp.GetKeyedService<IClaimDocumentParser>(ext)
               ?? throw new NotSupportedException($"No parser for '{ext}'");
    }
}

app.MapPost("/claims/{id:int}/documents", async (int id, IFormFile file,
        IClaimDocumentParserFactory factory, CancellationToken ct) =>
{
    var parser = factory.For(file.FileName);
    await using var stream = file.OpenReadStream();
    var lines = await parser.ParseAsync(stream, ct);
    return Results.Ok(new { id, total = lines.Sum(l => l.Amount), lines });
}).DisableAntiforgery();
// POST bill.pdf -> { "id": 1001, "total": 45000, "lines": [...] }
```

When the key is known at compile time, inject directly with `[FromKeyedServices]`:

```csharp
public sealed class HospitalCsvImportJob([FromKeyedServices(".csv")] IClaimDocumentParser parser)
{
    // always the CSV parser
}
```

### Option B: enumerate all implementations (self-describing products)

Each parser declares what it supports; the factory picks. Adding a format = add a class + one registration, the factory never changes.

```csharp
public interface IClaimDocumentParser
{
    bool CanParse(string extension);
    Task<IReadOnlyList<ClaimLine>> ParseAsync(Stream content, CancellationToken ct = default);
}

public sealed class ClaimDocumentParserFactory(IEnumerable<IClaimDocumentParser> parsers)
    : IClaimDocumentParserFactory
{
    public IClaimDocumentParser For(string fileName)
    {
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        return parsers.FirstOrDefault(p => p.CanParse(ext))
               ?? throw new NotSupportedException($"No parser for '{ext}'");
    }
}
// services.AddScoped<IClaimDocumentParser, PdfClaimParser>(); ... (registered without keys)
```

### Option C: `Func<T>` delegate factory

Useful when a singleton needs a fresh short-lived object on demand, or to defer creation.

```csharp
builder.Services.AddTransient<SmsSender>();
builder.Services.AddSingleton<Func<SmsSender>>(sp => () => sp.GetRequiredService<SmsSender>());

public sealed class OtpService(Func<SmsSender> createSms)
{
    public Task SendOtpAsync(string phone, string otp) => createSms().SendAsync(phone, $"OTP {otp}");
}

// Parameterised delegate factory
builder.Services.AddSingleton<Func<Channel, INotificationSender>>(sp => channel => channel switch
{
    Channel.Email    => sp.GetRequiredService<EmailSender>(),
    Channel.Sms      => sp.GetRequiredService<SmsSender>(),
    Channel.WhatsApp => sp.GetRequiredService<WhatsAppSender>(),
    _ => throw new ArgumentOutOfRangeException(nameof(channel))
});
```

**Careful with `IServiceProvider` in factories:** using it inside a dedicated factory class is fine (the factory *is* infrastructure). Using it all over business code is the Service Locator anti-pattern. Also, if a singleton factory resolves scoped services from the root provider, you get captive dependencies; register the factory as scoped or create scopes explicitly.

## 6. Variations

- **Parameterised factory method:** `CreateSender(Channel channel)` on the creator, overridden to add new channels.
- **Registry / dictionary-based factory:** replace the `switch` with a lookup table so new types can register themselves.

```csharp
public sealed class SenderRegistry
{
    private readonly Dictionary<Channel, Func<INotificationSender>> _map = new()
    {
        [Channel.Email]    = () => new EmailSender(),
        [Channel.Sms]      = () => new SmsSender(),
        [Channel.WhatsApp] = () => new WhatsAppSender(),
    };
    public void Register(Channel c, Func<INotificationSender> create) => _map[c] = create;
    public INotificationSender Create(Channel c) =>
        _map.TryGetValue(c, out var f) ? f() : throw new NotSupportedException(c.ToString());
}
```

- **Generic factory:** `T Create<T>() where T : new()` or `ActivatorUtilities.CreateInstance<T>(sp, extraArgs)` to build a type with DI plus runtime arguments.

```csharp
// Mix DI-resolved and runtime arguments
var report = ActivatorUtilities.CreateInstance<ClaimReportGenerator>(sp, claimId);
```

- **Static abstract interface members (C# 11+):** a type-level factory that generic code can call.

```csharp
public interface ICreatable<TSelf> where TSelf : ICreatable<TSelf>
{
    static abstract TSelf Create(string raw);
}
public sealed record PolicyNo(string Value) : ICreatable<PolicyNo>
{
    public static PolicyNo Create(string raw) => new(raw.Trim().ToUpperInvariant());
}
static T ParseAll<T>(string raw) where T : ICreatable<T> => T.Create(raw);
```

- **Lazy creation:** `Lazy<T>` or `Func<T>` to postpone expensive construction.

## 7. Where .NET Uses It

| API | Kind | What it creates |
| --- | --- | --- |
| `DbProviderFactory.CreateConnection()`, `CreateCommand()` | Factory method (and Abstract Factory, see that page) | Provider-specific `DbConnection`, `DbCommand` |
| `DbProviderFactories.GetFactory("Microsoft.Data.SqlClient")` | Simple factory / registry | A `DbProviderFactory` |
| `WebRequest.Create(uri)` (obsolete, use `HttpClient`) | Simple factory by URI scheme | `HttpWebRequest`, `FtpWebRequest`, `FileWebRequest` |
| `ILoggerFactory.CreateLogger(category)` / `ILoggerProvider.CreateLogger` | Factory method per provider | `ILogger` for console, debug, Seq... |
| `IHttpClientFactory.CreateClient("razorpay")` | Named factory | Configured `HttpClient` with pooled handlers |
| `Task.FromResult`, `TimeSpan.FromSeconds`, `Guid.NewGuid`, `Encoding.GetEncoding` | Static factory methods | Instances with descriptive names |
| `IDbContextFactory<TContext>.CreateDbContext()` (EF Core) | Factory for Blazor / background jobs | New `DbContext` per unit of work |
| `IServiceScopeFactory.CreateScope()` | Factory | New DI scope |
| `ActivatorUtilities.CreateInstance<T>` | Generic factory | Object with DI + runtime args |
| `XmlReader.Create(...)`, `JsonDocument.Parse(...)` | Static factory methods | Concrete reader implementations hidden behind abstract types |

```csharp
// IHttpClientFactory: named clients
builder.Services.AddHttpClient("razorpay", c => c.BaseAddress = new Uri("https://api.razorpay.example/"));
public sealed class RefundService(IHttpClientFactory factory)
{
    public Task<HttpResponseMessage> RefundAsync(string paymentId) =>
        factory.CreateClient("razorpay").PostAsync($"payments/{paymentId}/refund", null);
}
```

## 8. When to Use and When Not To

**Use when**

- The exact type to create depends on runtime data (file extension, user preference, country, config).
- Creation is complex (many arguments, configuration, validation) and you want it in one place.
- You want callers to depend on an interface, so new types can be added without changing them (Open/Closed).
- A framework base class must let subclasses supply objects (hook methods).
- A singleton needs to create short-lived objects on demand.

**Avoid when**

- There is only one implementation and no sign of a second; `new` or plain constructor injection is clearer (YAGNI).
- The DI container already does the job: if the type is fixed per environment, register it and inject it.
- The factory just forwards to `new` with no decision or setup.

**Pitfalls**

- **Factory becoming a god switch** with dozens of cases and dependencies; split it or use keyed services / self-describing products.
- **Service Locator leakage:** passing `IServiceProvider` into business classes "so they can create things".
- **Lifetime bugs:** a singleton factory resolving scoped services from the root provider.
- **Stringly-typed keys:** typos in `"whatsap"` fail at runtime; prefer enums or constants and validate at startup.
- **Returning `null`** for unknown types instead of throwing a clear `NotSupportedException`.
- **Subclass explosion** in classic Factory Method, one creator per product; a parameterised or DI-based factory is often simpler.

## 9. Related Patterns

| Pattern | Difference / combination |
| --- | --- |
| Abstract Factory | Creates a *family* of related objects through several factory methods; Factory Method creates one product |
| Template Method | Factory Method is a template method step that creates an object |
| Builder | Constructs one complex object step by step; factories create in one call |
| Prototype | Creates by cloning an existing instance instead of calling a constructor |
| Singleton | Factories are often singletons; a factory may hand out shared instances |
| Strategy | A factory often *selects* which strategy to use (`IShippingCostStrategy` by country) |
| Dependency Injection | A container is a generalised factory; keyed services replace many hand-written factories |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- GoF Factory Method: the creator declares an overridable method that returns a product; subclasses decide the concrete type.
- Simple factory (one method + `switch`) is not GoF but is the most common form.
- Static factory methods give named, validated, cacheable creation (`Money.Inr`, `TimeSpan.FromMinutes`).
- Callers depend on the product interface, so new products don't change them.
- In ASP.NET Core prefer keyed services (.NET 8+), `IEnumerable<T>` with self-describing products, or `Func<T>` over hand-rolled `new`.
- `IServiceProvider` belongs in factories and the composition root, not business code.
- Watch lifetimes: singleton factories must not capture scoped services.
- .NET: `DbProviderFactory`, `ILoggerFactory`, `IHttpClientFactory`, `IDbContextFactory<T>`, `WebRequest.Create`.

**Cheat sheet**

```csharp
// GoF Factory Method
public abstract class Dispatcher
{
    protected abstract INotificationSender CreateSender();
    public Task NotifyAsync(string to, string msg) => CreateSender().SendAsync(to, msg);
}
public sealed class SmsDispatcher : Dispatcher { protected override INotificationSender CreateSender() => new SmsSender(); }

// Simple factory
public static INotificationSender Create(Channel c) => c switch
{
    Channel.Email => new EmailSender(), Channel.Sms => new SmsSender(),
    _ => throw new ArgumentOutOfRangeException(nameof(c))
};

// Static factory method
public static Money Inr(decimal amount) => new(amount, "INR");

// Keyed services (.NET 8+)
services.AddKeyedScoped<IClaimDocumentParser, PdfClaimParser>(".pdf");
var parser = sp.GetRequiredKeyedService<IClaimDocumentParser>(".pdf");
public sealed class Job([FromKeyedServices(".csv")] IClaimDocumentParser parser) { }

// Func<T>
services.AddSingleton<Func<SmsSender>>(sp => () => sp.GetRequiredService<SmsSender>());
```

**Checklist**

- [ ] Explain GoF Factory Method vs simple factory vs static factory method
- [ ] Draw creator / concrete creator / product / concrete product
- [ ] Replace a repeated `if/else` creation chain with a factory
- [ ] Implement a DI factory with keyed services and `[FromKeyedServices]`
- [ ] Implement a factory using `IEnumerable<T>` and `CanParse`
- [ ] Use `Func<T>` to create transient objects from a singleton
- [ ] Explain why `IServiceProvider` in business code is a smell
- [ ] Name four factory APIs in .NET

**Interview questions (short answers)**

1. **What is the Factory Method pattern?** A creator defines a method for creating a product, and subclasses override it to choose the concrete class, so the creator's code works only with the product interface.
2. **Simple factory vs Factory Method?** A simple factory is one class choosing a type by parameter; Factory Method uses inheritance and polymorphism (subclasses decide).
3. **What is a static factory method?** A static method that returns an instance, giving creation a name and allowing validation, caching or returning subtypes (`TimeSpan.FromSeconds`).
4. **How does a factory support Open/Closed?** Clients depend on the interface; adding a product changes only the factory (or adds a registration), not clients.
5. **Factory Method vs Abstract Factory?** Factory Method creates one product; Abstract Factory groups several factory methods to create a family of related products.
6. **How do you build factories with ASP.NET Core DI?** Keyed services (`AddKeyedScoped`, `GetRequiredKeyedService`, `[FromKeyedServices]`), `IEnumerable<T>` selection, `Func<T>` delegates, or a factory class using `IServiceProvider`.
7. **When was keyed DI added?** .NET 8.
8. **Is injecting `IServiceProvider` bad?** In business classes yes (Service Locator, hidden dependencies); inside a dedicated factory or composition root it is acceptable.
9. **What is `IHttpClientFactory` for?** Creating configured `HttpClient` instances with pooled, recycled handlers to avoid socket exhaustion and stale DNS.
10. **What does `ActivatorUtilities.CreateInstance` do?** Creates an object resolving constructor parameters from DI while accepting extra runtime arguments.
11. **Give a .NET Factory Method example.** `DbProviderFactory.CreateConnection()` returns `SqlConnection`, `NpgsqlConnection` and so on depending on the concrete factory.
12. **How is Factory Method related to Template Method?** The factory method is a step in a template method whose implementation subclasses provide.
13. **What should a factory do for an unknown key?** Throw a clear exception (`NotSupportedException` / `ArgumentOutOfRangeException`), not return `null`.
14. **When is a factory overkill?** When there's one implementation, or DI can inject the right type directly.
