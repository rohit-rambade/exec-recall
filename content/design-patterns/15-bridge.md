# Bridge

Split a concept that varies in two directions into two separate hierarchies, an abstraction and an implementation, joined by composition: the class explosion problem, notifications × channels, reports × export formats, Bridge vs Adapter vs Strategy, and where .NET uses it.

## 1. Intent

**Bridge** is a structural pattern: *decouple an abstraction from its implementation so that the two can vary independently*. "Abstraction" here means the high-level thing the client uses (a notification, a report); "implementation" means the low-level platform that does the work (an email or SMS channel, a PDF or Excel writer). The abstraction holds a reference to an implementation interface (that reference is the "bridge") instead of inheriting from it.

**Analogy:** a TV remote and a TV. You can have a basic remote or an advanced remote with voice control; you can have a Sony TV or an LG TV. Any remote works with any TV because they talk through a common signal protocol. You don't need a "SonyVoiceRemote", "LgVoiceRemote", "SonyBasicRemote"... for every combination.

## 2. The Problem

The hospital sends notifications. There are kinds of notification (normal, urgent, reminder) and channels (email, SMS, WhatsApp). Modelling both with inheritance multiplies classes:

```csharp
public abstract class Notification { public abstract void Send(string to, string text); }

public class EmailNotification : Notification { /* send email */ }
public class SmsNotification : Notification { /* send SMS */ }

public class EmailUrgentNotification : EmailNotification { /* "URGENT:" prefix + email + retry */ }
public class SmsUrgentNotification : SmsNotification { /* "URGENT:" prefix + SMS + retry */ }
public class WhatsAppUrgentNotification : WhatsAppNotification { /* same urgent logic again */ }

public class EmailReminderNotification : EmailNotification { /* ... */ }
public class SmsReminderNotification : SmsNotification { /* ... */ }
public class WhatsAppReminderNotification : WhatsAppNotification { /* ... */ }
// 3 kinds × 3 channels = 9 classes. Add Push: 12. Add "Digest": 16.
```

```text
                    Notification
        ┌───────────────┼────────────────┐
     Email             SMS            WhatsApp
   ┌───┴───┐        ┌───┴───┐        ┌───┴───┐
 Urgent Reminder  Urgent Reminder  Urgent Reminder      <- urgent logic copied 3 times
```

**The pain**

- **Class explosion**: M kinds × N channels = M × N classes.
- The "urgent" logic is duplicated in every channel subclass; a bug fix has to be made three times.
- You can't change the channel at run time (user preference), because it is baked into the class.
- Two unrelated reasons to change (business rules of a notification kind and the technical details of a channel) live in the same class.

## 3. Structure

```mermaid
classDiagram
    class Notification {
        <<abstract>>
        #IMessageChannel channel
        +Send(recipient, text)
    }
    class AlertNotification {
        +Send(recipient, text)
    }
    class ReminderNotification {
        +Send(recipient, text)
    }
    class IMessageChannel {
        <<interface>>
        +Deliver(recipient, subject, body)
    }
    class EmailChannel
    class SmsChannel
    class WhatsAppChannel
    Notification <|-- AlertNotification
    Notification <|-- ReminderNotification
    Notification o--> IMessageChannel : bridge
    IMessageChannel <|.. EmailChannel
    IMessageChannel <|.. SmsChannel
    IMessageChannel <|.. WhatsAppChannel
```

| Participant | Role | In our example |
| --- | --- | --- |
| Abstraction | High-level interface used by clients; holds an implementor | `Notification` |
| Refined abstraction | Variants of the abstraction | `AlertNotification`, `ReminderNotification` |
| Implementor | Low-level interface for the platform-specific work | `IMessageChannel` |
| Concrete implementor | Platform implementations | `EmailChannel`, `SmsChannel`, `WhatsAppChannel` |

With Bridge, M kinds + N channels = M + N classes, and any kind works with any channel.

## 4. Implementation

```csharp
namespace Hospital.Notifications;

// ---- Implementor: HOW a message is physically delivered ----
public interface IMessageChannel
{
    string Name { get; }
    int MaxLength { get; }
    void Deliver(string recipient, string subject, string body);
}

public sealed class EmailChannel : IMessageChannel
{
    public string Name => "Email";
    public int MaxLength => 10_000;
    public void Deliver(string recipient, string subject, string body) =>
        Console.WriteLine($"[Email -> {recipient}] Subject: {subject} | {body}");
}

public sealed class SmsChannel : IMessageChannel
{
    public string Name => "SMS";
    public int MaxLength => 160;
    public void Deliver(string recipient, string subject, string body) =>
        Console.WriteLine($"[SMS -> {recipient}] {body}");               // SMS has no subject
}

public sealed class WhatsAppChannel : IMessageChannel
{
    public string Name => "WhatsApp";
    public int MaxLength => 4_096;
    public void Deliver(string recipient, string subject, string body) =>
        Console.WriteLine($"[WhatsApp -> {recipient}] *{subject}* {body}");
}

// ---- Abstraction: WHAT kind of notification, with its business rules ----
public abstract class Notification(IMessageChannel channel)
{
    protected IMessageChannel Channel { get; } = channel;      // the bridge

    public abstract void Send(string recipient, string text);

    protected string Fit(string text) =>
        text.Length <= Channel.MaxLength ? text : text[..(Channel.MaxLength - 3)] + "...";
}

// ---- Refined abstractions ----
public sealed class AlertNotification(IMessageChannel channel, int retries = 2) : Notification(channel)
{
    public override void Send(string recipient, string text)
    {
        for (var attempt = 1; attempt <= retries + 1; attempt++)
        {
            try
            {
                Channel.Deliver(recipient, "URGENT", Fit($"URGENT: {text}"));
                return;
            }
            catch (Exception) when (attempt <= retries)
            {
                Console.WriteLine($"  retry {attempt} on {Channel.Name}");
            }
        }
    }
}

public sealed class ReminderNotification(IMessageChannel channel, DateTime when) : Notification(channel)
{
    public override void Send(string recipient, string text) =>
        Channel.Deliver(recipient, "Reminder", Fit($"Reminder for {when:dd MMM, hh:mm tt}: {text}"));
}
```

**Any kind × any channel**

```csharp
using Hospital.Notifications;

IMessageChannel email = new EmailChannel(), sms = new SmsChannel(), whatsapp = new WhatsAppChannel();
var appointment = new DateTime(2026, 12, 3, 10, 30, 0);

Notification[] notifications =
[
    new AlertNotification(sms),
    new AlertNotification(email),
    new ReminderNotification(whatsapp, appointment),
    new ReminderNotification(sms, appointment)
];

foreach (var n in notifications)
    n.Send("Ravi Kumar", "Dr. Mehta, Cardiology, City Care");
```

```text
[SMS -> Ravi Kumar] URGENT: Dr. Mehta, Cardiology, City Care
[Email -> Ravi Kumar] Subject: URGENT | URGENT: Dr. Mehta, Cardiology, City Care
[WhatsApp -> Ravi Kumar] *Reminder* Reminder for 03 Dec, 10:30 AM: Dr. Mehta, Cardiology, City Care
[SMS -> Ravi Kumar] Reminder for 03 Dec, 10:30 AM: Dr. Mehta, Cardiology, City Care
```

Adding a `PushChannel` is one new class; every notification kind can use it immediately. Adding a `DigestNotification` is one new class; it works on every channel. The retry rule lives only in `AlertNotification`.

## 5. Real-World Example

**Report types × export formats.** The claims department produces several reports (claims summary, hospital-wise settlement) and each can be exported as PDF, Excel or CSV. Report classes decide *what* goes in the report; exporters decide *how* to write it.

```csharp
namespace Claims.Reporting;

// ---- Implementor ----
public interface IReportExporter
{
    string Format { get; }
    string ContentType { get; }
    byte[] Export(string title, IReadOnlyList<string> headers, IEnumerable<IReadOnlyList<string>> rows);
}

public sealed class CsvExporter : IReportExporter
{
    public string Format => "csv";
    public string ContentType => "text/csv";

    public byte[] Export(string title, IReadOnlyList<string> headers, IEnumerable<IReadOnlyList<string>> rows)
    {
        var sb = new StringBuilder().AppendLine(string.Join(',', headers));
        foreach (var r in rows) sb.AppendLine(string.Join(',', r.Select(Escape)));
        return Encoding.UTF8.GetBytes(sb.ToString());
    }

    private static string Escape(string v) => v.Contains(',') ? $"\"{v.Replace("\"", "\"\"")}\"" : v;
}

public sealed class PdfExporter : IReportExporter      // would wrap QuestPDF, iText, etc.
{
    public string Format => "pdf";
    public string ContentType => "application/pdf";
    public byte[] Export(string title, IReadOnlyList<string> headers, IEnumerable<IReadOnlyList<string>> rows) =>
        Encoding.UTF8.GetBytes($"%PDF-fake {title} ({rows.Count()} rows)");
}

public sealed class ExcelExporter : IReportExporter    // would wrap ClosedXML, EPPlus, etc.
{
    public string Format => "xlsx";
    public string ContentType => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    public byte[] Export(string title, IReadOnlyList<string> headers, IEnumerable<IReadOnlyList<string>> rows) =>
        Encoding.UTF8.GetBytes($"XLSX-fake {title}");
}

// ---- Abstraction ----
public record Claim(int ClaimId, string PatientName, string HospitalName, decimal Amount, decimal ApprovedAmount, string Status);

public abstract class Report(IReportExporter exporter)
{
    protected abstract string Title { get; }
    protected abstract IReadOnlyList<string> Headers { get; }
    protected abstract IEnumerable<IReadOnlyList<string>> BuildRows(IEnumerable<Claim> claims);

    public (byte[] Content, string ContentType, string FileName) Render(IEnumerable<Claim> claims) =>
        (exporter.Export(Title, Headers, BuildRows(claims)),
         exporter.ContentType,
         $"{Title.Replace(' ', '-').ToLowerInvariant()}.{exporter.Format}");
}

// ---- Refined abstractions ----
public sealed class ClaimsSummaryReport(IReportExporter exporter) : Report(exporter)
{
    protected override string Title => "Claims Summary";
    protected override IReadOnlyList<string> Headers => ["ClaimId", "Patient", "Hospital", "Amount", "Status"];
    protected override IEnumerable<IReadOnlyList<string>> BuildRows(IEnumerable<Claim> claims) =>
        claims.Select(c => (IReadOnlyList<string>)[c.ClaimId.ToString(), c.PatientName, c.HospitalName, c.Amount.ToString("F0"), c.Status]);
}

public sealed class HospitalSettlementReport(IReportExporter exporter) : Report(exporter)
{
    protected override string Title => "Hospital Settlement";
    protected override IReadOnlyList<string> Headers => ["Hospital", "Claims", "Approved"];
    protected override IEnumerable<IReadOnlyList<string>> BuildRows(IEnumerable<Claim> claims) =>
        claims.GroupBy(c => c.HospitalName)
              .Select(g => (IReadOnlyList<string>)[g.Key, g.Count().ToString(), g.Sum(c => c.ApprovedAmount).ToString("F0")]);
}
```

**ASP.NET Core wiring: pick the implementor per request**

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddKeyedSingleton<IReportExporter, CsvExporter>("csv");     // keyed services: .NET 8+
builder.Services.AddKeyedSingleton<IReportExporter, PdfExporter>("pdf");
builder.Services.AddKeyedSingleton<IReportExporter, ExcelExporter>("xlsx");

var app = builder.Build();

Claim[] claims =
[
    new(1001, "Ravi Kumar", "City Care", 45_000, 40_000, "Approved"),
    new(1002, "Anita Sharma", "City Care", 18_500, 18_500, "Settled"),
    new(1003, "John Mathew", "Apollo North", 72_000, 0, "Pending")
];

app.MapGet("/reports/{type}.{format}", (string type, string format, IServiceProvider sp) =>
{
    var exporter = sp.GetKeyedService<IReportExporter>(format);
    if (exporter is null) return Results.BadRequest($"Unknown format '{format}'");

    Report? report = type switch
    {
        "claims-summary" => new ClaimsSummaryReport(exporter),
        "hospital-settlement" => new HospitalSettlementReport(exporter),
        _ => null
    };
    if (report is null) return Results.NotFound();

    var (content, contentType, fileName) = report.Render(claims);
    return Results.File(content, contentType, fileName);
});

app.Run();
```

```text
GET /reports/hospital-settlement.csv
Hospital,Claims,Approved
City Care,2,58500
Apollo North,1,0

GET /reports/claims-summary.pdf   -> claims-summary.pdf (application/pdf)
```

2 reports × 3 formats = 6 combinations from 5 classes. A fourth format (JSON) or a third report (Rejection analysis) is one class each.

## 6. Variations

**Implementor chosen at run time.** Because the implementor is just a constructor argument, it can come from user preferences, configuration or a feature flag (`user.PreferredChannel`). Some designs allow changing it later with a setter, but immutable composition is simpler.

**Interface-only abstraction.** In C# the "abstraction" side often does not need a base class at all: refined abstractions can be independent classes that each take an `IMessageChannel`. Use an abstract base only when the abstractions share code (like `Fit()` above).

**Generic bridge.** `Report<TExporter> where TExporter : IReportExporter` fixes the implementor at compile time. Rarely worth it: you lose run-time switching, which is half the point.

**Delegate-based implementor.** For a one-method implementor, a `Func<string, string, Task>` works, but an interface is easier to register in DI, log and test.

**Bridge with Abstract Factory.** When a family of implementors must match (e.g. Windows vs Linux: file system + process + registry), an Abstract Factory creates a consistent set to hand to the abstractions.

## 7. Where .NET Uses It

| Abstraction | Implementor | Notes |
| --- | --- | --- |
| `ILogger` / `ILogger<T>` (what you log: categories, scopes, levels) | `ILoggerProvider` → `ILogger` per provider (Console, Debug, EventLog, Serilog, Application Insights) | `LoggerFactory` fans one log call out to every registered provider; both sides vary independently |
| ADO.NET `DbConnection`, `DbCommand`, `DbDataReader` | Provider classes: `SqlConnection`, `NpgsqlConnection`, `SqliteConnection` via `DbProviderFactory` | Code written against `Db*` works with any database |
| EF Core `DbContext` / LINQ queries | Database providers (SQL Server, PostgreSQL, SQLite, Cosmos) | Same model and queries, different SQL generation and execution |
| `Stream` (abstraction used everywhere) | Backing stores: `FileStream`, `MemoryStream`, `NetworkStream` | Readers/writers and decorators work over any backing store |
| `HttpClient` | `HttpMessageHandler` (`SocketsHttpHandler`, platform handlers on Android/iOS/WASM) | Same API, different transport per platform |
| `IDistributedCache` consumers | Redis, SQL Server, NCache implementations | Consumers don't change when the store does |
| `IFileProvider` | Physical, embedded, manifest-embedded providers | Static files and Razor views read from any source |
| MAUI controls | Platform handlers (Android, iOS, Windows) | One control abstraction, native implementation per platform |

## 8. When to Use and When Not To

**Use it when**

- A class varies along **two independent dimensions** and inheritance would produce M × N subclasses.
- You want to switch the implementation at run time (channel per user, export format per request, database per tenant).
- You want to hide platform-specific code (OS, vendor, storage) behind an interface so high-level logic is portable.
- Two teams own the two sides (business rules vs integrations) and should be able to change them independently.

**Avoid it when**

- There is only one dimension of variation: a simple interface (Strategy) is enough.
- There will only ever be one implementation: the extra interface is speculative.
- The two "dimensions" are not really independent (some combinations are invalid or need special code); forcing a bridge then fills implementors with `if (kind is ...)` checks.

**Pitfalls**

- A leaky implementor interface: if `IMessageChannel` grows `SendSmsWithDltTemplate(...)`, the abstraction becomes channel-aware again. Keep the implementor interface at the lowest common level and expose capabilities (`MaxLength`, `SupportsAttachments`) instead.
- Confusing "abstraction" here with C# `abstract`: in Bridge it means the high-level side the client uses.
- Over-design: Bridge is worth it when you see (or clearly expect) the second dimension, not before.

## 9. Related Patterns

| | Bridge | Adapter | Strategy |
| --- | --- | --- | --- |
| Category | Structural | Structural | Behavioural |
| When applied | Designed up front | Retrofitted to existing code | Designed up front |
| Problem | Two dimensions of variation (M × N classes) | Incompatible interface | Interchangeable algorithms for one task |
| Structure | Abstraction hierarchy **holds** an implementor hierarchy | Adapter wraps one adaptee to fit a target | Context holds one strategy |
| What varies | Both sides independently | Nothing; it makes things fit | The algorithm only |
| Example | `Notification` × `IMessageChannel` | `PayZenGatewayAdapter : IPaymentGateway` | `IDiscountStrategy` in checkout |

- Bridge and Strategy look the same in code (a class holding an interface). The difference is intent: Strategy swaps an algorithm for one context; Bridge has a hierarchy on *both* sides and separates high-level abstraction from low-level platform.
- A concrete implementor is often an Adapter around a vendor SDK (`SmsChannel` wraps a Twilio-style client).
- Abstract Factory can create matching implementors; Decorator can wrap implementors (a `RetryingChannel : IMessageChannel`).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Bridge separates an abstraction (what the client uses) from its implementation (platform work) so both can vary independently.
- It replaces M × N subclasses with M + N classes via composition.
- The "bridge" is the reference from the abstraction to the implementor interface.
- The implementor can be chosen at run time (DI, keyed services, user preference).
- Keep the implementor interface primitive and generic; business rules stay in the abstraction.
- .NET examples: `ILogger` + `ILoggerProvider`, ADO.NET `Db*` classes + providers, EF Core providers, `HttpClient` + handlers.
- Bridge is designed up front; Adapter is retrofitted.

**Cheat sheet**

```csharp
public interface IMessageChannel                         // Implementor
{
    void Deliver(string to, string subject, string body);
}
public sealed class SmsChannel : IMessageChannel { public void Deliver(string to, string s, string b) { /* SMS */ } }
public sealed class EmailChannel : IMessageChannel { public void Deliver(string to, string s, string b) { /* email */ } }

public abstract class Notification(IMessageChannel channel)   // Abstraction
{
    protected IMessageChannel Channel { get; } = channel;     // the bridge
    public abstract void Send(string to, string text);
}
public sealed class AlertNotification(IMessageChannel c) : Notification(c)   // Refined abstraction
{
    public override void Send(string to, string text) => Channel.Deliver(to, "URGENT", $"URGENT: {text}");
}

new AlertNotification(new SmsChannel()).Send("Ravi", "Report ready");
```

**Checklist**

- [ ] Explain Bridge with the remote/TV analogy
- [ ] Show the class explosion problem with M × N subclasses
- [ ] Name the four participants: abstraction, refined abstraction, implementor, concrete implementor
- [ ] Implement notifications × channels with composition
- [ ] Implement reports × exporters and choose the exporter per request with keyed services
- [ ] Explain Bridge vs Adapter vs Strategy
- [ ] Describe `ILogger` / `ILoggerProvider` as a Bridge
- [ ] Explain why the implementor interface should stay low-level

**Interview questions (short answers)**

1. **What is the Bridge pattern?** Separating an abstraction from its implementation into two hierarchies connected by composition, so each varies independently.
2. **What problem does it solve?** Class explosion when a type varies in two dimensions (M × N subclasses) and duplicated logic across them.
3. **What is the "bridge"?** The reference the abstraction holds to the implementor interface.
4. **Does "abstraction" mean an abstract class?** Not necessarily; it means the high-level side clients use. It may be an abstract class, interface or plain class.
5. **Bridge vs Adapter?** Bridge is designed up front for independent variation; Adapter fits an existing incompatible interface after the fact.
6. **Bridge vs Strategy?** Similar structure; Strategy swaps one algorithm in a context, Bridge separates two full hierarchies (high-level vs platform).
7. **How many classes for 3 notification kinds and 4 channels?** 7 with Bridge (3 + 4) instead of 12 with inheritance.
8. **Can the implementation change at run time?** Yes, inject a different implementor (constructor, factory, keyed service).
9. **Give a .NET example.** `ILogger` with `ILoggerProvider`s; ADO.NET `DbConnection` with SQL Server/PostgreSQL providers; EF Core database providers.
10. **What principle does Bridge apply?** Composition over inheritance, plus Single Responsibility and Open/Closed for both dimensions.
11. **When is Bridge overkill?** When there's only one dimension or one implementation.
12. **What goes wrong if the implementor interface is too specific?** The abstraction becomes coupled to one platform and the bridge stops being independent.
13. **How do you pick an implementor in ASP.NET Core?** Keyed services (`AddKeyedSingleton` + `GetKeyedService`), a factory, or options/configuration.
