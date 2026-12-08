# Insecure Deserialization & Mass Assignment

Two ways untrusted input shapes your objects in ways you didn't intend: insecure deserialization (the payload chooses which types get created) and mass assignment / over-posting (the payload sets properties it shouldn't). Covers `BinaryFormatter`, Newtonsoft `TypeNameHandling`, System.Text.Json polymorphism, XML/XXE, signing round-tripped data, and binding requests safely to the `Claim` entity. Test only applications you own or are authorised to test.

## 1. Insecure Deserialization: How It Works

**Deserialization** turns bytes (JSON, XML, binary) into objects. It becomes dangerous when the **data decides the type** to instantiate. Some types run code in their constructors, property setters, finalizers or callbacks ("gadgets"). If an attacker can pick the type and its property values, they can chain gadgets to read files, call URLs or execute commands.

```mermaid
graph LR
    P["Untrusted payload"] --> D["Deserializer"]
    D -->|"payload names the type"| G["Gadget type created"]
    G --> S["Side effects: file, network, process"]
    D -->|"type fixed by your code"| SAFE["Your DTO only"]
```

| Safe-ish pattern | Dangerous pattern |
| --- | --- |
| Deserialize into a **known DTO type** chosen by your code | Payload carries a type name (`$type`, `__type`, binary type info) |
| Polymorphism with an explicit allow-list of derived types | Polymorphism over `object` or open base types |
| Data formats (JSON, Protobuf) with schemas | Formats that serialize the object graph with type identities |

Other risks even with fixed types: huge or deeply nested payloads (DoS), and trusting deserialized data (e.g. a "role" in a cookie) without integrity protection.

## 2. `BinaryFormatter` and Other Dangerous Serializers

`BinaryFormatter` deserializes arbitrary types from the stream and can't be made safe for untrusted input. Microsoft marked it obsolete, disabled it by default in ASP.NET Core, and **removed the implementation in .NET 9**: calls throw `PlatformNotSupportedException` unless you add an unsupported compatibility package. Check the current .NET docs for migration guidance.

| Serializer | Risk with untrusted data | Guidance |
| --- | --- | --- |
| `BinaryFormatter` | Arbitrary type instantiation | Never; removed in .NET 9 |
| `SoapFormatter`, `NetDataContractSerializer`, `ObjectStateFormatter`, `LosFormatter` | Embed type info | Don't use with untrusted input |
| `JavaScriptSerializer` with a `SimpleTypeResolver` | Type names in JSON | Avoid |
| Newtonsoft.Json with `TypeNameHandling != None` | `$type` chooses the type | Keep `None`, or use a strict `SerializationBinder` |
| `DataContractSerializer` / `XmlSerializer` | Type fixed by caller (known types) | Safer; still limit `KnownTypes` and watch XML parsing |
| `System.Text.Json` | No type names by default; polymorphism only via allow-list | Recommended default |

**Vulnerable legacy code**

```csharp
// BAD: deserializing a cached "draft claim" blob that the client can modify
public DraftClaim LoadDraft(byte[] blob)
{
#pragma warning disable SYSLIB0011
    var f = new BinaryFormatter();
    return (DraftClaim)f.Deserialize(new MemoryStream(blob));   // the cast happens AFTER the damage
#pragma warning restore SYSLIB0011
}
```

**Fixed**

```csharp
public DraftClaim? LoadDraft(string json) =>
    JsonSerializer.Deserialize<DraftClaim>(json, JsonOptions.Strict);   // type chosen by code
```

## 3. `TypeNameHandling` in Newtonsoft.Json

Newtonsoft.Json can emit and honour a `$type` property. With `TypeNameHandling.All`, `Auto` or `Objects`, the **payload** chooses the .NET type.

**Vulnerable**

```csharp
var settings = new JsonSerializerSettings { TypeNameHandling = TypeNameHandling.Auto };

public class ClaimEvent
{
    public int ClaimId { get; set; }
    public object? Payload { get; set; }      // object + TypeNameHandling = any type
}

var evt = JsonConvert.DeserializeObject<ClaimEvent>(body, settings);
```

An attacker can send `{"ClaimId":1,"Payload":{"$type":"Some.Dangerous.Type, Assembly", ...}}` and the deserializer will try to create that type.

**Fixed options**

```csharp
// 1) Best: no type names at all
var settings = new JsonSerializerSettings { TypeNameHandling = TypeNameHandling.None };

// 2) If you truly need polymorphism: a binder that allows only your types
public sealed class ClaimEventBinder : ISerializationBinder
{
    private static readonly Dictionary<string, Type> Allowed = new()
    {
        ["submitted"] = typeof(ClaimSubmitted),
        ["approved"]  = typeof(ClaimApproved),
    };

    public Type BindToType(string? assemblyName, string typeName) =>
        Allowed.TryGetValue(typeName, out var t) ? t
        : throw new JsonSerializationException($"Type '{typeName}' not allowed");

    public void BindToName(Type serializedType, out string? assemblyName, out string? typeName)
    {
        assemblyName = null;
        typeName = Allowed.First(kv => kv.Value == serializedType).Key;
    }
}

var safe = new JsonSerializerSettings
{
    TypeNameHandling = TypeNameHandling.Auto,
    SerializationBinder = new ClaimEventBinder(),
    MaxDepth = 32
};
```

Also avoid `object`, `dynamic` and broad base types as property types in DTOs that receive untrusted JSON.

## 4. System.Text.Json Polymorphism with `[JsonDerivedType]`

System.Text.Json (STJ) has no `$type`-chooses-anything mode. Polymorphism (.NET 7+) works only for derived types you **declare** on the base type, with discriminators you choose.

```csharp
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(ClaimSubmitted), "submitted")]
[JsonDerivedType(typeof(ClaimApproved),  "approved")]
public abstract record ClaimEvent(int ClaimId);

public sealed record ClaimSubmitted(int ClaimId, decimal Amount) : ClaimEvent(ClaimId);
public sealed record ClaimApproved(int ClaimId, decimal ApprovedAmount, int ApprovedBy) : ClaimEvent(ClaimId);

var evt = JsonSerializer.Deserialize<ClaimEvent>("""{"kind":"approved","ClaimId":1007,"ApprovedAmount":15000,"ApprovedBy":3}""");
// Unknown "kind" values fail; no arbitrary types can be created
```

Recommended STJ options for untrusted input:

```csharp
public static class JsonOptions
{
    public static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web)
    {
        MaxDepth = 32,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,   // .NET 8+: reject unknown fields
        AllowTrailingCommas = false,
        NumberHandling = JsonNumberHandling.Strict,
    };
}
```

`UnmappedMemberHandling.Disallow` also helps with mass assignment detection (section 8).

## 5. Untrusted XML and XXE

XML has **DTDs** and **external entities**. A document can define an entity that refers to a local file or URL; a parser that resolves it may leak file contents or make server-side requests (**XXE**, which overlaps with SSRF).

Illustrative only:

```xml
<!DOCTYPE claim [ <!ENTITY x SYSTEM "file:///etc/hostname"> ]>
<claim><note>&x;</note></claim>
```

In modern .NET (.NET Core and later), `XmlReader.Create` defaults to `DtdProcessing.Prohibit` and `XmlResolver` defaults are safe; older .NET Framework APIs (`XmlDocument`, `XmlTextReader` before 4.5.2) were risky by default. Defaults vary by API and version, so **set them explicitly** and check the current docs.

**Vulnerable**

```csharp
var settings = new XmlReaderSettings
{
    DtdProcessing = DtdProcessing.Parse,           // enables DTDs
    XmlResolver = new XmlUrlResolver()             // resolves external entities
};
using var reader = XmlReader.Create(upload.OpenReadStream(), settings);
var doc = XDocument.Load(reader);
```

**Fixed**

```csharp
var settings = new XmlReaderSettings
{
    DtdProcessing = DtdProcessing.Prohibit,        // throw on any DTD
    XmlResolver = null,                            // never resolve external resources
    MaxCharactersInDocument = 5_000_000,           // limit size (entity expansion, huge docs)
    MaxCharactersFromEntities = 0,
};
using var reader = XmlReader.Create(upload.OpenReadStream(), settings);
var doc = XDocument.Load(reader);
```

For hospital claim batches arriving as XML (e.g. EDI-style feeds), parse with the fixed settings, then validate against an XSD and map into DTOs.

## 6. Signing Data That Must Round-Trip

Sometimes you hand data to the client and get it back: a draft claim in a hidden field, a "return URL", pagination state, a download token. The client can modify it. Don't trust it unless it's **integrity-protected**.

| Need | Tool |
| --- | --- |
| Opaque token, maybe confidential, with expiry | ASP.NET Core Data Protection (`IDataProtector`, `ToTimeLimitedDataProtector()`) |
| Tamper-evident but readable value | HMAC-SHA256 over the value with a server secret |
| Avoid round-tripping at all | Store server-side, give the client an ID (and check access to that ID) |

```csharp
public sealed class DraftProtector(IDataProtectionProvider provider)
{
    private readonly ITimeLimitedDataProtector _p =
        provider.CreateProtector("ClaimsApi.DraftClaim.v1").ToTimeLimitedDataProtector();

    public string Protect(DraftClaim d) =>
        _p.Protect(JsonSerializer.Serialize(d, JsonOptions.Strict), TimeSpan.FromHours(2));

    public DraftClaim? Unprotect(string token)
    {
        try { return JsonSerializer.Deserialize<DraftClaim>(_p.Unprotect(token), JsonOptions.Strict); }
        catch (CryptographicException) { return null; }      // tampered or expired
    }
}
```

```csharp
// Plain HMAC for a readable value (compare in constant time)
static string Sign(string value, byte[] key) =>
    Convert.ToHexString(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes(value)));

static bool Verify(string value, string sig, byte[] key) =>
    CryptographicOperations.FixedTimeEquals(
        Convert.FromHexString(Sign(value, key)), Convert.FromHexString(sig));
```

Signing proves integrity, not safety: still deserialize into a fixed type and validate. See "Cryptography for Developers".

## 7. Mass Assignment / Over-Posting: How It Works

Model binding fills every public settable property whose name matches the input. If you bind straight to an **entity**, the client can set fields that only the server should control.

```csharp
public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public int HospitalId { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public ClaimStatus Status { get; set; }           // server-controlled
    public decimal? ApprovedAmount { get; set; }      // server-controlled
    public int? ApprovedByEmployeeId { get; set; }    // server-controlled
}
```

**Vulnerable**

```csharp
[HttpPost]
[Authorize(Roles = "ClaimsOfficer")]
public async Task<IActionResult> Create(Claim claim, CancellationToken ct)
{
    db.Claims.Add(claim);                     // whatever the client sent
    await db.SaveChangesAsync(ct);
    return CreatedAtAction(nameof(Get), new { id = claim.ClaimId }, claim);
}

[HttpPut("{id:int}")]
public async Task<IActionResult> Update(int id, Claim claim, CancellationToken ct)
{
    db.Entry(claim).State = EntityState.Modified;   // every column overwritten
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

```http
POST /api/claims HTTP/1.1
Content-Type: application/json
Authorization: Bearer ...

{ "policyId": 12, "hospitalId": 2, "claimDate": "2026-11-30", "amount": 120000,
  "status": "Approved", "approvedAmount": 120000, "approvedByEmployeeId": 1 }
```

The claim is created already approved, bypassing the approval workflow and its access checks. On `PUT`, the client could also change `HospitalId` to move a claim into another hospital. This is **API3 Broken Object Property Level Authorization** in the OWASP API Security Top 10 (2023).

## 8. Fixes for Mass Assignment

**Fix 1: request DTOs containing only client-settable fields (preferred)**

```csharp
public sealed record CreateClaimRequest(
    [property: Range(1, int.MaxValue)] int PolicyId,
    [property: Range(1, int.MaxValue)] int HospitalId,
    DateOnly ClaimDate,
    [property: Range(1, 10_000_000)] decimal Amount);

public sealed record UpdateClaimRequest(DateOnly ClaimDate, decimal Amount);
```

**Fix 2: explicit mapping, server sets the rest**

```csharp
[HttpPost]
[Authorize(Roles = "ClaimsOfficer")]
public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest req,
    [FromServices] ICurrentUser me, CancellationToken ct)
{
    if (!me.IsAdmin && req.HospitalId != me.HospitalId) return Forbid();

    var claim = new Claim
    {
        PolicyId   = req.PolicyId,
        HospitalId = req.HospitalId,
        ClaimDate  = req.ClaimDate,
        Amount     = req.Amount,
        Status     = ClaimStatus.Pending,          // server decides
    };
    db.Claims.Add(claim);
    await db.SaveChangesAsync(ct);
    return CreatedAtAction(nameof(Get), new { id = claim.ClaimId }, ClaimDto.From(claim));
}

[HttpPut("{id:int}")]
public async Task<IActionResult> Update(int id, UpdateClaimRequest req, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);   // scoped by query filter
    if (claim is null) return NotFound();
    if (claim.Status != ClaimStatus.Pending) return Conflict();

    claim.ClaimDate = req.ClaimDate;              // only these two
    claim.Amount    = req.Amount;
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

Mapping libraries (AutoMapper, Mapster) are fine if the **source type** is the restricted DTO; mapping an entity-shaped input with "ignore" rules is error-prone when new properties are added.

**Fix 3: `[BindNever]` / `[Bind]` (MVC form binding)**

```csharp
public class ClaimFormModel
{
    public int PolicyId { get; set; }
    public decimal Amount { get; set; }
    [BindNever] public ClaimStatus Status { get; set; }       // ignored by form/query binding
}

public IActionResult Create([Bind("PolicyId,Amount")] ClaimFormModel model) { ... }
```

Caveat: `[BindNever]` and `[Bind]` apply to **model binding from forms, route and query values**. JSON bodies (`[FromBody]`) are handled by the input formatter (System.Text.Json), which ignores those attributes. For JSON use DTOs, or `[JsonIgnore]` / `init`-only/read-only properties. DTOs are the clearer fix.

**Fix 4: reject unknown fields** so over-posting attempts are visible:

```csharp
builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow);   // minimal APIs
builder.Services.AddControllers().AddJsonOptions(o =>
    o.JsonSerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow); // controllers
```

This turns `"status": "Approved"` into a `400` instead of silently ignoring it. Weigh it against client compatibility (older clients sending extra fields).

## 9. JSON Patch Risks

`JsonPatchDocument<T>` lets clients send operations like `{"op":"replace","path":"/status","value":"Approved"}`. Applied to an entity, it can change **any** property, including nested ones.

**Vulnerable**

```csharp
[HttpPatch("{id:int}")]
public async Task<IActionResult> Patch(int id, JsonPatchDocument<Claim> patch, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct);
    patch.ApplyTo(claim!);                 // can set Status, ApprovedAmount, HospitalId...
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

**Fixed**

```csharp
public sealed class ClaimPatchModel
{
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
}

[HttpPatch("{id:int}")]
public async Task<IActionResult> Patch(int id, JsonPatchDocument<ClaimPatchModel> patch, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();

    var model = new ClaimPatchModel { ClaimDate = claim.ClaimDate, Amount = claim.Amount };
    patch.ApplyTo(model, ModelState);       // only paths on the patch model exist
    if (!TryValidateModel(model)) return ValidationProblem(ModelState);

    claim.ClaimDate = model.ClaimDate;
    claim.Amount = model.Amount;
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

Patch a restricted model, validate it, then copy allowed fields. (ASP.NET Core JSON Patch historically relied on Newtonsoft.Json; newer releases add a System.Text.Json-based implementation. Check the current docs for your version.)

## 10. How to Test Your App

**Mass assignment: send extra fields and assert they're ignored or rejected**

```csharp
[Fact]
public async Task Create_ignores_or_rejects_server_controlled_fields()
{
    var client = _factory.CreateClientAs(role: "ClaimsOfficer", hospitalId: 2);   // test helper
    var res = await client.PostAsJsonAsync("/api/claims", new
    {
        policyId = 12, hospitalId = 2, claimDate = "2026-11-30", amount = 120000,
        status = "Approved", approvedAmount = 120000, approvedByEmployeeId = 1
    });

    if (res.StatusCode == HttpStatusCode.BadRequest) return;      // strict mode rejected it: good

    res.EnsureSuccessStatusCode();
    var created = await res.Content.ReadFromJsonAsync<ClaimDto>();
    Assert.Equal("Pending", created!.Status);
    Assert.Null(created.ApprovedAmount);
}
```

**Deserialization**

- Code review / SAST: search for `BinaryFormatter`, `SoapFormatter`, `NetDataContractSerializer`, `LosFormatter`, `TypeNameHandling`, `DtdProcessing.Parse`, `XmlUrlResolver`, `object`/`dynamic` DTO properties. The .NET analyzers (CA2300-series, CA5360-series) flag many of these.
- Unit test: an XML document with a DOCTYPE must throw `XmlException`.
- Unit test: a JSON payload with an unknown `kind` discriminator must fail.
- Unit test: a tampered protected token returns `null`.

```csharp
[Fact]
public void Xml_with_dtd_is_rejected()
{
    const string xml = "<!DOCTYPE c [<!ENTITY x \"y\">]><c>&x;</c>";
    Assert.Throws<XmlException>(() => ClaimXmlParser.Parse(new StringReader(xml)));
}
```

- ZAP against your local app: its active scan includes XXE checks on XML endpoints; supplement with the tests above.

**Checklist**

- [ ] No `BinaryFormatter` or type-name-carrying serializers on untrusted input
- [ ] Newtonsoft `TypeNameHandling.None` (or strict binder)
- [ ] STJ polymorphism only via `[JsonDerivedType]`; `MaxDepth` set
- [ ] XML: `DtdProcessing.Prohibit`, `XmlResolver = null`, size limits
- [ ] Round-tripped data protected with Data Protection or HMAC
- [ ] Request DTOs; no entity binding; explicit mapping
- [ ] JSON Patch applied to restricted models only
- [ ] Tests send extra fields and assert they have no effect

## 11. Practice

1. **Spot the vulnerability.**
   ```csharp
   services.AddControllers().AddNewtonsoftJson(o =>
       o.SerializerSettings.TypeNameHandling = TypeNameHandling.Objects);
   ```
   *Answer:* Every request body can name its own .NET types via `$type`. Set `TypeNameHandling.None`; if polymorphism is required, use an allow-list binder or move to STJ `[JsonDerivedType]`.

2. **Spot the vulnerability.**
   ```csharp
   public async Task<IActionResult> Edit(int id, [FromForm] Employee e)
   { db.Update(e); await db.SaveChangesAsync(); return Ok(); }
   ```
   *Answer:* Over-posting: a user editing their profile can post `Role=Admin` or `Salary`. Use an edit DTO with allowed fields and map onto the loaded entity (also check the user may edit `id`).

3. **A teammate adds `[BindNever]` to `Claim.Status` and considers the JSON API fixed.** Is it? *Answer:* No: `[BindNever]` doesn't affect `[FromBody]` JSON input formatters. Use a request DTO (or `[JsonIgnore]`).

4. **Why is `catch` after `(DraftClaim)formatter.Deserialize(...)` not a defence?** *Answer:* The dangerous object is created and its code runs during deserialization, before the cast fails.

5. **What test proves your XML parser is safe from XXE?** *Answer:* Feed a document containing a `DOCTYPE`/entity declaration and assert it throws (with `DtdProcessing.Prohibit`) and no external resource is resolved.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Insecure deserialization is dangerous when the payload chooses the type; gadget types run code during construction.
- `BinaryFormatter` is removed in .NET 9; never use it or similar formatters for untrusted data.
- Newtonsoft `TypeNameHandling` other than `None` lets `$type` choose types; use a strict binder if you must.
- System.Text.Json polymorphism is allow-listed via `[JsonDerivedType]`; set `MaxDepth`, consider `UnmappedMemberHandling.Disallow`.
- XML: prohibit DTDs and null the resolver to prevent XXE; set it explicitly even where defaults are safe.
- Data that round-trips through the client must be signed (Data Protection or HMAC) or kept server-side.
- Mass assignment: binding to entities lets clients set `Status`, `ApprovedAmount`, `HospitalId`. Use request DTOs and explicit mapping.
- `[BindNever]` doesn't affect JSON bodies. JSON Patch must target a restricted model.

**Cheat sheet**

```text
Deserialization
  Never         BinaryFormatter, SoapFormatter, NetDataContractSerializer, LosFormatter on untrusted data
  Newtonsoft    TypeNameHandling.None   (or SerializationBinder allow-list + MaxDepth)
  STJ           [JsonPolymorphic] + [JsonDerivedType(typeof(X), "x")]; MaxDepth = 32;
                UnmappedMemberHandling = Disallow
  XML           new XmlReaderSettings { DtdProcessing = Prohibit, XmlResolver = null, MaxCharactersInDocument = ... }
  Round-trip    IDataProtector (.ToTimeLimitedDataProtector()) or HMACSHA256 + FixedTimeEquals

Mass assignment
  Bad           Create(Claim claim) / db.Entry(claim).State = Modified / JsonPatchDocument<Claim>
  Good          Create(CreateClaimRequest req) -> new Claim { ..., Status = Pending }
                load entity -> copy allowed fields -> SaveChanges
  MVC forms     [BindNever], [Bind("A,B")]   (not for [FromBody] JSON)
  Test          POST extra fields (status, approvedAmount) -> 400 or ignored
```

**Checklist**

- [ ] Explain why type-carrying deserializers are dangerous
- [ ] Replace `BinaryFormatter` with a typed JSON contract
- [ ] Configure Newtonsoft safely or migrate to STJ
- [ ] Implement STJ polymorphism with `[JsonDerivedType]`
- [ ] Parse untrusted XML with DTDs prohibited and no resolver
- [ ] Protect round-tripped data with Data Protection or HMAC
- [ ] Demonstrate over-posting on `POST /api/claims` in a local test
- [ ] Fix it with request DTOs and explicit mapping
- [ ] Restrict JSON Patch to a patch model
- [ ] Write tests that send extra fields

**Interview questions (short answers)**

1. **What is insecure deserialization?** Deserializing untrusted data in a way that lets it control which types are created or how objects behave, leading to code execution, data tampering or DoS.
2. **Why was `BinaryFormatter` removed?** It can instantiate arbitrary types from the stream and can't be secured for untrusted input; .NET 9 removed the implementation.
3. **What does `TypeNameHandling.Auto` do?** Lets Newtonsoft.Json read `$type` from the payload to choose the .NET type when the declared type isn't concrete.
4. **How do you do polymorphism safely in System.Text.Json?** Declare allowed derived types with `[JsonDerivedType]` and a discriminator; unknown discriminators fail.
5. **What is a gadget?** An existing type whose construction or property setters have side effects that can be chained by a malicious payload.
6. **What is XXE?** XML External Entity processing: a DTD entity referencing files or URLs that the parser resolves, leaking data or causing SSRF.
7. **How do you prevent XXE in .NET?** `DtdProcessing.Prohibit`, `XmlResolver = null`, size limits; set them explicitly.
8. **How do you trust data the client sends back?** Sign or encrypt it (Data Protection, HMAC) or keep it server-side and send an ID.
9. **What is mass assignment?** Binding client input to an object so the client can set properties it shouldn't, like `Status` or `Role`.
10. **Best fix for over-posting?** Request DTOs with only client-settable fields and explicit mapping; the server sets the rest.
11. **Does `[BindNever]` protect JSON APIs?** No; it affects form/query/route binding, not `[FromBody]` input formatters.
12. **Why is JSON Patch risky?** Applied to an entity, operations can change any property path; apply to a restricted model instead.
13. **What does `UnmappedMemberHandling.Disallow` do?** Makes System.Text.Json reject unknown JSON properties, surfacing over-posting attempts as 400s.
14. **Which OWASP API Top 10 (2023) item covers mass assignment?** API3 Broken Object Property Level Authorization.
15. **How do you test for mass assignment?** Send requests with extra server-controlled fields and assert they're rejected or have no effect.
