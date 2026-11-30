# Adapter

Make a class with an incompatible interface work where your code expects a different one: object vs class adapters, wrapping a legacy SOAP client and a payment SDK, adapting formats such as XML to DTOs, the anti-corruption layer, and adapters inside .NET.

## 1. Intent

**Adapter** is a structural pattern: *convert the interface of a class into another interface clients expect, letting classes work together that couldn't otherwise because of incompatible interfaces*. Your code depends on an interface you own (`IPaymentGateway`, `IHospitalDirectory`); an adapter implements that interface by translating calls to a third-party or legacy API you cannot change.

**Analogy:** a travel plug adapter. Your Indian laptop charger has a three-pin plug; the UK socket is different. You don't rewire the charger or the hotel wall; you put a small adapter in between that converts one shape into the other.

## 2. The Problem

The claims system needs to verify that a hospital is on the network. The only source is an old SOAP service whose generated client looks like this (you can't change it):

```csharp
// Generated / third-party code: cannot be modified
public class LegacyHospitalSoapClient
{
    // Returns XML as a string, uses a numeric region code, throws SoapFaultException on errors
    public string GetHospitalRecordXml(string hospCode, int regionCd, bool includeInactive) =>
        """
        <HospitalRecord>
          <HOSP_CD>CC-101</HOSP_CD>
          <HOSP_NM>City Care</HOSP_NM>
          <NETWORK_FLG>Y</NETWORK_FLG>
          <ROOM_RENT_LIMIT_PAISE>500000</ROOM_RENT_LIMIT_PAISE>
        </HospitalRecord>
        """;
}
```

Without an adapter, the SOAP details leak into business code:

```csharp
public class ClaimValidator(LegacyHospitalSoapClient soap)
{
    public bool CanProcess(Claim claim)
    {
        // Region code, XML parsing, "Y"/"N" flags and paise everywhere
        var xml = soap.GetHospitalRecordXml(claim.HospitalCode, 27, false);
        var doc = XDocument.Parse(xml);
        var isNetwork = doc.Root!.Element("NETWORK_FLG")!.Value == "Y";
        var limit = decimal.Parse(doc.Root.Element("ROOM_RENT_LIMIT_PAISE")!.Value) / 100;
        return isNetwork && claim.RoomRentPerDay <= limit;
    }
}
```

**The pain**

- Business logic is tied to XML element names, region codes and units (paise vs rupees).
- Unit tests need a real SOAP endpoint or fake XML strings.
- When the hospital service moves to REST, every caller changes.
- The same parsing is copied into every class that needs hospital data.

## 3. Structure

```mermaid
classDiagram
    class IHospitalDirectory {
        <<interface>>
        +GetHospitalAsync(code) HospitalInfo
    }
    class LegacyHospitalAdapter {
        -LegacyHospitalSoapClient client
        +GetHospitalAsync(code) HospitalInfo
    }
    class LegacyHospitalSoapClient {
        +GetHospitalRecordXml(hospCode, regionCd, includeInactive) string
    }
    class ClaimValidator {
        +CanProcessAsync(claim) bool
    }
    ClaimValidator --> IHospitalDirectory : target
    IHospitalDirectory <|.. LegacyHospitalAdapter
    LegacyHospitalAdapter --> LegacyHospitalSoapClient : adaptee
```

| Participant | Role | In our example |
| --- | --- | --- |
| Target | The interface the client expects (you own it) | `IHospitalDirectory`, `IPaymentGateway` |
| Client | Code that works only with the target | `ClaimValidator`, `CheckoutService` |
| Adaptee | Existing class with an incompatible interface | `LegacyHospitalSoapClient`, `PayZenSdkClient` |
| Adapter | Implements Target, translates calls to the Adaptee | `LegacyHospitalAdapter`, `PayZenGatewayAdapter` |

### Object adapter vs class adapter

| | Object adapter | Class adapter |
| --- | --- | --- |
| How | Adapter **holds** an adaptee instance (composition) | Adapter **inherits** from the adaptee and implements the target |
| C# support | Always works | Only if adaptee is a non-sealed class; C# has single inheritance |
| Adapts subclasses of adaptee | Yes (pass any instance) | No, bound to one class |
| Can override adaptee behaviour | No (only wrap) | Yes |
| Exposes adaptee's public members | No (clean) | Yes (leaks the old API) |
| Recommendation | **Default choice** | Rare; only for small tweaks of a non-sealed class |

```csharp
// Class adapter (for comparison): inherits the adaptee
public class LegacyHospitalClassAdapter : LegacyHospitalSoapClient, IHospitalDirectory
{
    public Task<HospitalInfo?> GetHospitalAsync(string code, CancellationToken ct = default) =>
        Task.FromResult(HospitalXmlMapper.Map(GetHospitalRecordXml(code, 27, false)));
    // Callers can still call GetHospitalRecordXml directly: the old API leaks through
}
```

## 4. Implementation

An object adapter that converts the SOAP call, the XML format and the units into a clean domain record.

```csharp
using System.Xml.Linq;

namespace Claims.Adapter;

// Target: designed for our domain, not for the SOAP service
public record HospitalInfo(string Code, string Name, bool IsNetworkHospital, decimal RoomRentLimitPerDay);

public interface IHospitalDirectory
{
    Task<HospitalInfo?> GetHospitalAsync(string code, CancellationToken ct = default);
}

// Translation of format and units in one place
public static class HospitalXmlMapper
{
    public static HospitalInfo? Map(string xml)
    {
        if (string.IsNullOrWhiteSpace(xml)) return null;
        var root = XDocument.Parse(xml).Root!;
        return new HospitalInfo(
            Code: (string)root.Element("HOSP_CD")!,
            Name: (string)root.Element("HOSP_NM")!,
            IsNetworkHospital: (string?)root.Element("NETWORK_FLG") == "Y",
            RoomRentLimitPerDay: (decimal)root.Element("ROOM_RENT_LIMIT_PAISE")! / 100m);   // paise -> rupees
    }
}

public class SoapFaultException(string message) : Exception(message);
public class HospitalDirectoryUnavailableException(string message, Exception inner) : Exception(message, inner);

// Adapter (object adapter)
public sealed class LegacyHospitalAdapter(LegacyHospitalSoapClient client, int regionCode = 27) : IHospitalDirectory
{
    public Task<HospitalInfo?> GetHospitalAsync(string code, CancellationToken ct = default)
    {
        try
        {
            var xml = client.GetHospitalRecordXml(code.ToUpperInvariant(), regionCode, includeInactive: false);
            return Task.FromResult(HospitalXmlMapper.Map(xml));
        }
        catch (SoapFaultException ex)                          // translate vendor exceptions too
        {
            throw new HospitalDirectoryUnavailableException($"Hospital lookup failed for {code}", ex);
        }
    }
}

// Client: knows nothing about SOAP or XML
public record Claim(int ClaimId, string PatientName, string HospitalCode, decimal Amount, decimal RoomRentPerDay);

public class ClaimValidator(IHospitalDirectory hospitals)
{
    public async Task<string> ValidateAsync(Claim claim)
    {
        var h = await hospitals.GetHospitalAsync(claim.HospitalCode);
        return h switch
        {
            null => "Rejected: unknown hospital",
            { IsNetworkHospital: false } => "Rejected: not a network hospital",
            _ when claim.RoomRentPerDay > h.RoomRentLimitPerDay =>
                $"Pending: room rent {claim.RoomRentPerDay:N0} above limit {h.RoomRentLimitPerDay:N0}",
            _ => $"OK: {h.Name}, limit {h.RoomRentLimitPerDay:N0}/day"
        };
    }
}
```

**Running it**

```csharp
IHospitalDirectory directory = new LegacyHospitalAdapter(new LegacyHospitalSoapClient());
var validator = new ClaimValidator(directory);

Console.WriteLine(await validator.ValidateAsync(new Claim(1001, "Ravi Kumar", "cc-101", 45_000, 4_500)));
Console.WriteLine(await validator.ValidateAsync(new Claim(1002, "Anita Sharma", "cc-101", 18_500, 6_000)));
```

```text
OK: City Care, limit 5,000/day
Pending: room rent 6,000 above limit 5,000
```

Tests now use a fake `IHospitalDirectory` (an in-memory dictionary) with no XML at all. When the hospital service moves to REST, you write a `RestHospitalAdapter` and change one DI registration.

## 5. Real-World Example

**Payment SDK with an awkward API behind your `IPaymentGateway`.** The checkout code is written against your own interface. A new provider's SDK uses amounts in paise as `long`, string status codes, callbacks instead of `async`, and its own exception type.

```csharp
namespace Payments;

// ---- Target (owned by us) ----
public record PaymentRequest(string OrderId, decimal Amount, string Currency = "INR");
public record PaymentResult(bool Success, string TransactionId, string? Error = null);

public interface IPaymentGateway
{
    string Name { get; }
    Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default);
    Task<PaymentResult> RefundAsync(string transactionId, decimal amount, CancellationToken ct = default);
}

// ---- Adaptee: fictional third-party SDK (cannot change) ----
public class PayZenSdkClient
{
    public void CreateCharge(long amountInPaise, string currencyIso, string merchantRef,
                             Action<string /*txnId*/, string /*statusCode*/> onComplete)
    {
        var code = amountInPaise > 0 ? "00" : "E14";
        onComplete($"PZ-{Guid.NewGuid():N}"[..12], code);
    }

    public string ReverseCharge(string txnId, long amountInPaise) => "00";   // "00" = success
}

// ---- Adapter ----
public sealed class PayZenGatewayAdapter(PayZenSdkClient sdk, ILogger<PayZenGatewayAdapter> logger) : IPaymentGateway
{
    public string Name => "PayZen";

    public Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default)
    {
        var tcs = new TaskCompletionSource<PaymentResult>(TaskCreationOptions.RunContinuationsAsynchronously);

        // Callback API -> Task API
        sdk.CreateCharge(ToPaise(request.Amount), request.Currency, request.OrderId, (txnId, code) =>
            tcs.TrySetResult(code == "00"
                ? new PaymentResult(true, txnId)
                : new PaymentResult(false, txnId, MapError(code))));

        ct.Register(() => tcs.TrySetCanceled(ct));
        return tcs.Task;
    }

    public Task<PaymentResult> RefundAsync(string transactionId, decimal amount, CancellationToken ct = default)
    {
        var code = sdk.ReverseCharge(transactionId, ToPaise(amount));
        logger.LogInformation("PayZen refund {Txn} -> {Code}", transactionId, code);
        return Task.FromResult(new PaymentResult(code == "00", transactionId, code == "00" ? null : MapError(code)));
    }

    private static long ToPaise(decimal rupees) => (long)decimal.Round(rupees * 100, MidpointRounding.AwayFromZero);

    private static string MapError(string code) => code switch
    {
        "E14" => "Invalid amount",
        "E51" => "Insufficient funds",
        _ => $"Provider error {code}"
    };
}
```

**DI registration and use**

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<PayZenSdkClient>();                       // adaptee
builder.Services.AddScoped<IPaymentGateway, PayZenGatewayAdapter>();    // adapter as the target

var app = builder.Build();

app.MapPost("/orders/{id}/pay", async (string id, decimal amount, IPaymentGateway gateway) =>
{
    var result = await gateway.ChargeAsync(new PaymentRequest(id, amount));
    return result.Success ? Results.Ok(result) : Results.UnprocessableEntity(result);
});

app.Run();
```

```text
POST /orders/ORD-5521/pay?amount=1499.50
200 { "success": true, "transactionId": "PZ-3f9a1c0b2", "error": null }
```

Switching to `StripeGateway` or `RazorPayGateway` later is a change in `Program.cs` only. With multiple providers, register each adapter as a keyed service (`AddKeyedScoped<IPaymentGateway, PayZenGatewayAdapter>("payzen")`) and let a Strategy pick one per request.

### Anti-corruption layer

In Domain-Driven Design, an **anti-corruption layer (ACL)** is a set of adapters plus translators that sits between your domain and an external or legacy system. Its job is to stop the other system's model (names like `HOSP_CD`, flags like `"Y"`, paise, status codes) from "corrupting" your domain model.

```text
  Your domain                     Anti-corruption layer                    External system
  ┌─────────────────┐   ┌─────────────────────────────────────────┐   ┌──────────────────────┐
  │ ClaimValidator  │──►│ IHospitalDirectory                      │   │ LegacyHospitalSoap   │
  │ HospitalInfo    │   │ LegacyHospitalAdapter + XML mapper      │──►│ HOSP_CD, NETWORK_FLG │
  │ PaymentResult   │   │ PayZenGatewayAdapter + error mapping    │   │ paise, "E14" codes   │
  └─────────────────┘   └─────────────────────────────────────────┘   └──────────────────────┘
```

An adapter is the building block; an ACL is the architectural boundary made of adapters, mappers and sometimes a facade.

## 6. Variations

**Two-way adapter.** Implements both interfaces so old and new code can use the same object during a migration.

**Generic / delegate-based adapter.** For one-method interfaces, a lambda is enough:

```csharp
public interface IClock { DateTimeOffset Now { get; } }
public sealed class DelegateClock(Func<DateTimeOffset> now) : IClock { public DateTimeOffset Now => now(); }

IClock clock = new DelegateClock(() => TimeProvider.System.GetUtcNow());   // adapts TimeProvider to IClock
```

**Extension-method adapters.** When you only need a different shape, not a different type:

```csharp
public static class LegacyHospitalExtensions
{
    public static HospitalInfo? GetHospital(this LegacyHospitalSoapClient c, string code) =>
        HospitalXmlMapper.Map(c.GetHospitalRecordXml(code, 27, false));
}
```

This doesn't give you an interface to mock, so prefer a real adapter class for dependencies.

**Collection / format adapters.** Adapting data shapes rather than services: XML or CSV rows to DTOs, a vendor's JSON to your record using a `JsonConverter`, `Stream` to `IEnumerable<string>`.

**Async adapters.** Callback to `Task` (with `TaskCompletionSource`, shown above), APM `BeginX/EndX` to `Task` (`Task.Factory.FromAsync`), events to `IAsyncEnumerable<T>` (with `System.Threading.Channels`).

```csharp
// IObservable<T> -> IAsyncEnumerable<T> using a Channel
public static async IAsyncEnumerable<T> ToAsyncEnumerable<T>(this IObservable<T> source,
    [EnumeratorCancellation] CancellationToken ct = default)
{
    var channel = Channel.CreateUnbounded<T>();
    using var sub = source.Subscribe(new ChannelObserver<T>(channel.Writer));
    await foreach (var item in channel.Reader.ReadAllAsync(ct))
        yield return item;
}

file sealed class ChannelObserver<T>(ChannelWriter<T> writer) : IObserver<T>
{
    public void OnNext(T value) => writer.TryWrite(value);
    public void OnError(Exception error) => writer.TryComplete(error);
    public void OnCompleted() => writer.TryComplete();
}
// System.Linq.Async / System.Reactive already ship ToAsyncEnumerable() and ToObservable().
```

## 7. Where .NET Uses It

| API | What it adapts |
| --- | --- |
| `StreamReader` / `StreamWriter` | A byte `Stream` into the character-based `TextReader` / `TextWriter` API |
| `StringReader` / `StringWriter` | A `string` / `StringBuilder` into `TextReader` / `TextWriter` |
| `TextWriter.Synchronized`, `Console.Out` | Console handle exposed as a `TextWriter` |
| `DbDataAdapter` (`SqlDataAdapter`) | ADO.NET commands/readers into a `DataSet` / `DataTable` (fill and update) |
| `XmlReader.Create(TextReader)` / `XmlNodeReader` | A text source or DOM into the streaming `XmlReader` API |
| `Stream.AsInputStream()` / `AsStream()` | .NET streams ↔ WinRT streams |
| `IAsyncEnumerable` ↔ `IObservable` (`System.Linq.Async`, Rx `ToObservable()`) | Pull-based ↔ push-based sequences |
| `Task.Factory.FromAsync` | Old APM `BeginX/EndX` methods into `Task` |
| `Microsoft.Extensions.Logging` providers (Serilog, NLog) | Third-party loggers into `ILogger` |
| `IOptions<T>` + `ConfigurationBinder` | Key/value configuration into typed objects |
| `HttpClientHandler` / `SocketsHttpHandler` | OS socket APIs into `HttpMessageHandler` |
| `ReadOnlyCollection<T>` / `AsReadOnly()` | `IList<T>` into a read-only view |
| EF Core value converters | Database column types into CLR types (e.g. enum ↔ string) |

## 8. When to Use and When Not To

**Use it when**

- You want to use a third-party, legacy or generated class whose interface doesn't match yours.
- You want your domain to depend on your own interface, not a vendor SDK (testability, swappable providers).
- You are migrating from an old system to a new one and need both behind one contract.
- You need to translate formats or units (XML/JSON shapes, paise/rupees, status codes, time zones).

**Avoid it when**

- You own both sides: change the interface instead of adding a layer.
- The interfaces already match: a wrapper with pure pass-through methods adds nothing.
- The adaptee's model is fundamentally different (sync vs streaming, stateful vs stateless) and the adapter has to fake behaviour: rethink the target interface.

**Pitfalls**

- **Leaky adapters**: returning vendor types or throwing vendor exceptions through the target interface. Map types *and* errors.
- Putting business rules in the adapter. It should translate, not decide; decisions belong in the client/domain.
- Designing the target interface around the adaptee ("`IPayZenGateway`"). Design it from what your domain needs.
- Sync-over-async inside adapters (`.Result`, `.Wait()`): use `TaskCompletionSource` or real async APIs.
- Lossy translation: be explicit about rounding (money), time zones, and fields that have no equivalent.

## 9. Related Patterns

| Pattern | Changes interface? | Purpose |
| --- | --- | --- |
| **Adapter** | Yes: converts to a different, expected interface | Make existing incompatible code fit |
| Decorator | No: same interface | Add behaviour (logging, caching) |
| Proxy | No: same interface | Control access (lazy, remote, security) |
| Facade | Yes: new simpler interface over *many* classes | Simplify a subsystem |
| Bridge | Designed up front | Let abstraction and implementation vary independently |

- Adapter is usually applied **after** the fact to existing classes; Bridge is designed **before** so both sides can vary.
- Facade defines a new simple interface over a subsystem; Adapter reuses an existing interface for one class.
- Strategy often chooses between several adapters (`IPaymentGateway` per provider).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Adapter converts one interface into another that clients expect, without changing either side.
- Object adapter (composition) is the default in C#; class adapter (inheritance) is rarely useful.
- Design the target interface from your domain's needs, then adapt vendors to it.
- Translate everything: method shape, data format, units, error codes, exceptions, sync/async style.
- Adapters make vendor code mockable and swappable through DI.
- An anti-corruption layer is a boundary made of adapters and mappers that protects your domain model.
- .NET is full of adapters: `StreamReader`, `StringWriter`, `DbDataAdapter`, `Task.Factory.FromAsync`.

**Cheat sheet**

```csharp
public interface IPaymentGateway                     // Target (ours)
{
    Task<PaymentResult> ChargeAsync(PaymentRequest r, CancellationToken ct = default);
}

public sealed class VendorGatewayAdapter(VendorSdk sdk) : IPaymentGateway   // Adapter
{
    public async Task<PaymentResult> ChargeAsync(PaymentRequest r, CancellationToken ct = default)
    {
        try
        {
            var resp = await sdk.DoChargeAsync((long)(r.Amount * 100), r.Currency);   // adaptee
            return new PaymentResult(resp.Code == "00", resp.Ref);                     // map back
        }
        catch (VendorException ex) { return new PaymentResult(false, "", ex.Message); }
    }
}

builder.Services.AddSingleton<VendorSdk>();
builder.Services.AddScoped<IPaymentGateway, VendorGatewayAdapter>();
```

**Checklist**

- [ ] Explain Adapter with the travel-plug analogy
- [ ] Name the four participants: target, client, adaptee, adapter
- [ ] Compare object and class adapters
- [ ] Wrap a legacy SOAP/XML client behind a domain interface
- [ ] Map units, formats and error codes inside the adapter
- [ ] Convert a callback API to `Task` with `TaskCompletionSource`
- [ ] Register an adapter in DI and swap it without changing callers
- [ ] Explain the anti-corruption layer
- [ ] Contrast Adapter with Decorator, Proxy, Facade and Bridge
- [ ] Name three adapters in the .NET BCL

**Interview questions (short answers)**

1. **What is the Adapter pattern?** A wrapper that converts one class's interface into another interface the client expects.
2. **Object vs class adapter?** Object adapter wraps an adaptee instance (composition); class adapter inherits from it. C# favours object adapters.
3. **Why not call the third-party SDK directly?** It couples your domain to vendor types, makes testing hard, and makes switching providers expensive.
4. **Who owns the target interface?** Your application; it should reflect your domain, not the vendor.
5. **Should adapters translate exceptions?** Yes; callers should not see vendor exception types.
6. **Adapter vs Facade?** Adapter makes one existing interface fit an expected one; Facade creates a new simpler interface over many classes.
7. **Adapter vs Decorator?** Decorator keeps the same interface and adds behaviour; Adapter changes the interface.
8. **Adapter vs Bridge?** Adapter retrofits incompatible classes; Bridge is designed up front to separate abstraction from implementation.
9. **What is an anti-corruption layer?** A DDD boundary of adapters and translators that stops an external model leaking into your domain.
10. **Give .NET examples.** `StreamReader` (Stream → TextReader), `StringWriter`, `DbDataAdapter`, `Task.Factory.FromAsync`, logging providers.
11. **How do you adapt a callback API to async/await?** Use `TaskCompletionSource<T>` and complete it from the callback.
12. **Can an adapter contain business logic?** It shouldn't; only translation. Decisions belong in the domain.
13. **How does Adapter help testing?** Clients depend on an interface you can fake, so tests need no real external system.
14. **What is a two-way adapter?** One that implements both the old and new interfaces, useful during migrations.
